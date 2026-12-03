import Foundation
import FluidAudio

// Transcription model server (#204). Same shape as the other Swift helpers:
// one newline-delimited JSON object per line on stdin, one reply per line on
// stdout, everything human-readable goes to stderr. The Electron side
// (electron/transcriptionHelper.js) supervises this process and waits for
// the {"event":"ready"} line before it lets a dictation through.
//
// Protocol
//   -> {"id":"1","cmd":"transcribe","wav":"<base64 WAV>","lang":"en","terms":["Siobhan"]}
//   <- {"id":"1","status":"ok","text":"...","ms":312}
//   <- {"id":"1","status":"error","reason":"..."}
//   -> {"id":"2","cmd":"ping"}          <- {"id":"2","status":"ok"}
//   -> {"id":"3","cmd":"transcribeFile","path":"/abs/path.m4a","lang":"auto"}
//   <- {"id":"3","status":"ok","text":"...","ms":48213}
//   <- {"id":"3","status":"error","reason":"..."}
//   startup: {"event":"ready"} once the model is loaded, or
//            {"event":"error","message":"..."} then exit(1) if it can't load.
//
// #253: "transcribeFile" is the drop-a-file path - unlike "transcribe" it
// reads straight from disk (no base64 round-trip; the file is already
// there and could be long) and hands the URL to AVAudioFile-backed
// decoding, which resamples whatever format AVFoundation can open and
// auto-chunks past ASRConfig.default's 30s streamingThreshold. No ffmpeg,
// no manual chunking - FluidAudio already does both for the file-URL
// overload of transcribe(). Runs on the same resident model as live
// dictation, so a long file transcription can delay a concurrent
// push-to-talk until it finishes - accepted for now, see #253's PR.

func elog(_ message: String) {
    FileHandle.standardError.write(Data(("transcription-helper: " + message + "\n").utf8))
}

// stdout carries protocol only - every write here is exactly one JSON line.
func emit(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object) else {
        elog("failed to serialise a reply, dropping it")
        return
    }
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data("\n".utf8))
}

// Bridge the async FluidAudio API into this blocking read loop. Dictation is
// already serialised upstream (one push-to-talk at a time), so a request at a
// time is exactly right and there is no queue to manage here.
final class ResultBox<T>: @unchecked Sendable {
    var value: Result<T, Error>?
}

func blocking<T>(_ operation: @Sendable @escaping () async -> Result<T, Error>) -> Result<T, Error> {
    let box = ResultBox<T>()
    let semaphore = DispatchSemaphore(value: 0)
    Task.detached {
        box.value = await operation()
        semaphore.signal()
    }
    semaphore.wait()
    return box.value!
}

// MARK: - Audio shaping (dictation only)

// The capture window records 16 kHz mono 16-bit PCM. Parakeet drops leading
// speech when a clip starts abruptly, and FluidAudio throws on clips under
// 0.3 s, so a dictation is padded with silence and a clip too short to hold a
// word is reported as no speech instead of as an error.
let sampleRate = 16000
let leadPadSamples = sampleRate / 2          // 0.5 s
let tailPadSamples = sampleRate * 3 / 10     // 0.3 s
let minSpeechSamples = sampleRate * 3 / 10   // 0.3 s

func decodeWav(_ wav: Data) -> [Float]? {
    let bytes = [UInt8](wav)
    func u16(_ at: Int) -> Int { Int(bytes[at]) | Int(bytes[at + 1]) << 8 }
    func u32(_ at: Int) -> Int { u16(at) | u16(at + 2) << 16 }
    guard bytes.count >= 12, String(decoding: bytes[0..<4], as: UTF8.self) == "RIFF",
          String(decoding: bytes[8..<12], as: UTF8.self) == "WAVE"
    else { return nil }
    var format = false
    var offset = 12
    while offset + 8 <= bytes.count {
        let id = String(decoding: bytes[offset..<offset + 4], as: UTF8.self)
        let size = u32(offset + 4)
        let body = offset + 8
        if id == "fmt " {
            guard body + 16 <= bytes.count, u16(body) == 1, u16(body + 2) == 1,
                  u32(body + 4) == sampleRate, u16(body + 14) == 16
            else { return nil }
            format = true
        } else if id == "data" {
            guard format else { return nil }
            let end = min(body + size, bytes.count)
            var samples = [Float]()
            samples.reserveCapacity((end - body) / 2)
            var at = body
            while at + 1 < end {
                samples.append(Float(Int16(bitPattern: UInt16(u16(at)))) / 32768)
                at += 2
            }
            return samples
        }
        offset = body + size + (size & 1)
    }
    return nil
}

// MARK: - Names boost (#322)

// FluidAudio boosts vocabulary with a separate CTC model that spots the
// listed terms in the audio and rewrites the transcript where its acoustic
// evidence beats the primary model's word. The session is rebuilt only when
// the term list changes, since tokenising and indexing it is the slow part.
final class NamesBooster: @unchecked Sendable {
    // The spotter-anchored rescue swaps in a listed term whenever the CTC
    // model hears it, even when the transcript's own word looks nothing
    // like it, so a list of project identifiers rewrote correct words
    // ("Call Zanzibar"). Without it a term replaces only a word the primary
    // model already spelled something like it, which is the case that
    // matters for a misheard name.
    private static let rescorerConfig = VocabularyRescorer.Config(spotterRescueEnabled: false)

    // Raised from FluidAudio's 0.52 after "mouth" became "OAuth" in an
    // ordinary sentence.
    private static let minSimilarity: Float = 0.65

    private let models: CtcModels
    private let tokenizer: CtcTokenizer
    private var termsKey = ""
    private var session: VocabularyBoostingSession?

    init(models: CtcModels, tokenizer: CtcTokenizer) {
        self.models = models
        self.tokenizer = tokenizer
    }

    private func session(for terms: [String]) async -> VocabularyBoostingSession? {
        let key = terms.joined(separator: "\n")
        if key == termsKey { return session }
        termsKey = key
        session = nil
        let tokenised = terms.compactMap { text -> CustomVocabularyTerm? in
            let ids = tokenizer.encode(text)
            return ids.isEmpty ? nil : CustomVocabularyTerm(text: text, ctcTokenIds: ids)
        }
        guard !tokenised.isEmpty else { return nil }
        do {
            session = try await VocabularyBoostingSession(
                vocabulary: CustomVocabularyContext(terms: tokenised, minSimilarity: Self.minSimilarity),
                ctcModels: models,
                config: Self.rescorerConfig)
        } catch {
            elog("could not build the names list, boosting is off for it: \(error)")
        }
        return session
    }

    func boost(text: String, result: ASRResult, samples: [Float], terms: [String]) async -> String {
        guard !terms.isEmpty, let timings = result.tokenTimings,
              let session = await session(for: terms)
        else { return text }
        return await session.rescore(text: text, tokenTimings: timings, audioSamples: samples)?.text ?? text
    }
}

// MARK: - Model load

elog("loading Parakeet TDT 0.6b v3 (CoreML / ANE) - the first run downloads the model bundles from Hugging Face, which takes a few minutes")

let loaded = blocking { () -> Result<AsrManager, Error> in
    do {
        let models = try await AsrModels.downloadAndLoad(version: .v3)
        let manager = AsrManager(config: .default)
        try await manager.loadModels(models)
        return .success(manager)
    } catch {
        return .failure(error)
    }
}

let asr: AsrManager
switch loaded {
case .success(let manager):
    asr = manager
case .failure(let error):
    emit(["event": "error", "message": "\(error)"])
    elog("model load failed: \(error)")
    exit(1)
}

// The CTC model for the names boost is optional: if it cannot be fetched or
// loaded, dictation still works, just without the boost.
let booster: NamesBooster? = {
    let loaded = blocking { () -> Result<NamesBooster, Error> in
        do {
            let models = try await CtcModels.downloadAndLoad(variant: .ctc110m)
            let tokenizer = try await CtcTokenizer.load(from: CtcModels.defaultCacheDirectory(for: .ctc110m))
            return .success(NamesBooster(models: models, tokenizer: tokenizer))
        } catch {
            return .failure(error)
        }
    }
    switch loaded {
    case .success(let booster):
        return booster
    case .failure(let error):
        elog("names boost unavailable: \(error)")
        return nil
    }
}()

emit(["event": "ready"])
elog("ready")

// Shared by "transcribe" and "transcribeFile" (#253).
func languageHint(_ object: [String: Any]) -> Language? {
    guard let code = object["lang"] as? String, code != "auto" else { return nil }
    return Language(rawValue: code)
}

// MARK: - Command loop

while let line = readLine(strippingNewline: true) {
    if line.isEmpty { continue }
    guard let data = line.data(using: .utf8),
          let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let id = object["id"] as? String,
          let command = object["cmd"] as? String
    else {
        elog("ignoring a malformed request line")
        continue
    }

    switch command {
    case "ping":
        emit(["id": id, "status": "ok"])

    case "transcribe":
        guard let base64 = object["wav"] as? String,
              let wav = Data(base64Encoded: base64),
              wav.count > 44
        else {
            emit(["id": id, "status": "error", "reason": "transcribe needs a base64 \"wav\" field carrying a WAV payload"])
            continue
        }

        let language = languageHint(object)
        let terms = (object["terms"] as? [String]) ?? []

        guard var audio = decodeWav(wav) else {
            emit(["id": id, "status": "error", "reason": "the WAV must be 16 kHz mono 16-bit PCM"])
            continue
        }
        if audio.count < minSpeechSamples {
            emit(["id": id, "status": "ok", "text": "", "ms": 0])
            elog("ignored \(audio.count) samples of audio, too short to hold speech")
            continue
        }
        let spoken = audio
        audio = [Float](repeating: 0, count: leadPadSamples) + audio + [Float](repeating: 0, count: tailPadSamples)
        let padded = audio

        let startedAt = Date()
        let outcome = blocking { () -> Result<String, Error> in
            do {
                var state = TdtDecoderState.make(decoderLayers: await asr.decoderLayerCount)
                let result = try await asr.transcribe(padded, decoderState: &state, language: language)
                var text = result.text
                if let booster {
                    text = await booster.boost(text: text, result: result, samples: padded, terms: terms)
                }
                return .success(text)
            } catch {
                return .failure(error)
            }
        }

        switch outcome {
        case .success(let text):
            let ms = Int(Date().timeIntervalSince(startedAt) * 1000)
            emit(["id": id, "status": "ok", "text": text, "ms": ms])
            elog("transcribed \(spoken.count) samples of audio in \(ms)ms")
        case .failure(let error):
            emit(["id": id, "status": "error", "reason": "\(error)"])
            elog("transcription failed: \(error)")
        }

    case "transcribeFile":
        // #253: dropped-file transcription. No base64, no temp copy, no
        // manual chunking - the file is already on disk, and the file-URL
        // overload of transcribe() resamples via AVAudioFile (whatever
        // format AVFoundation can open: WAV, AIFF, CAF, M4A/AAC, MP3, …)
        // and auto-chunks past the 30s streaming threshold on its own.
        guard let path = object["path"] as? String, !path.isEmpty else {
            emit(["id": id, "status": "error", "reason": "transcribeFile needs a non-empty \"path\" field"])
            continue
        }
        let url = URL(fileURLWithPath: path)
        guard FileManager.default.fileExists(atPath: url.path) else {
            emit(["id": id, "status": "error", "reason": "no file at \(path)"])
            continue
        }

        let language = languageHint(object)
        let startedAt = Date()
        let outcome = blocking { () -> Result<String, Error> in
            do {
                var state = TdtDecoderState.make(decoderLayers: await asr.decoderLayerCount)
                let result = try await asr.transcribe(url, decoderState: &state, language: language)
                return .success(result.text)
            } catch {
                return .failure(error)
            }
        }

        switch outcome {
        case .success(let text):
            let ms = Int(Date().timeIntervalSince(startedAt) * 1000)
            emit(["id": id, "status": "ok", "text": text, "ms": ms])
            elog("transcribed file \(url.lastPathComponent) in \(ms)ms")
        case .failure(let error):
            emit(["id": id, "status": "error", "reason": "\(error)"])
            elog("file transcription failed for \(url.lastPathComponent): \(error)")
        }

    default:
        emit(["id": id, "status": "error", "reason": "unknown command \"\(command)\""])
    }
}
