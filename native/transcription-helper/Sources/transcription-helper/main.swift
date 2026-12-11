import Foundation
import FluidAudio
import AudioShaping
import CallTurns

// Transcription model server (#204). Same shape as the other Swift helpers:
// one newline-delimited JSON object per line on stdin, one reply per line on
// stdout, everything human-readable goes to stderr. The Electron side
// (electron/transcriptionHelper.js) supervises this process and waits for
// the {"event":"ready"} line before it lets a dictation through.
//
// Launch: transcription-helper [--model <id>]. The id names one of the five
// models in electron/modelCatalog.js (parakeet-unified-en, parakeet-v2,
// parakeet-v3, parakeet-tdt-ctc-110m, cohere-transcribe); the default is
// parakeet-v3. One model is loaded for the process's life, so the app starts
// a new helper to switch.
//
// Protocol
//   -> {"id":"1","cmd":"transcribe","wav":"<base64 WAV>","lang":"en","terms":["Siobhan"]}
//   <- {"id":"1","status":"ok","text":"...","ms":312}
//   <- {"id":"1","status":"error","reason":"..."}
//   -> {"id":"2","cmd":"ping"}          <- {"id":"2","status":"ok"}
//   -> {"id":"3","cmd":"transcribeFile","path":"/abs/path.m4a","lang":"auto"}
//   <- {"id":"3","status":"ok","text":"...","ms":48213}
//   <- {"id":"3","status":"error","reason":"..."}
//   -> {"id":"4","cmd":"transcribeCall","micPath":"/abs/mic.wav","callPath":"/abs/call-app.wav","lang":"en"}
//   <- {"id":"4","status":"ok","turns":[{"speaker":"You","start":20.7,"end":30.6,"text":"..."},
//        {"speaker":"Speaker 1",...}],"speakers":2,"ms":2357}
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
    // One write under a lock: transcribeCall replies from its own task while
    // the command loop may be replying to a dictation.
    emitLock.withLock { FileHandle.standardOutput.write(data + Data("\n".utf8)) }
}

let emitLock = NSLock()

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

// The engine behind the loaded model. Dictation hands it 16 kHz mono samples;
// a dropped file hands it a path.
protocol SpeechEngine: Sendable {
    func transcribe(samples: [Float], language: Language?, terms: [String]) async throws -> String
    func transcribeFile(url: URL, language: Language?) async throws -> String
    // Word timings for one chunk, in seconds from the chunk's start. Only
    // the TDT engine reports token timings.
    func words(samples: [Float], language: Language?) async throws -> [TimedWord]
    var givesWordTimings: Bool { get }
}

extension SpeechEngine {
    var givesWordTimings: Bool { false }
    func words(samples: [Float], language: Language?) async throws -> [TimedWord] {
        throw NSError(domain: "transcription-helper", code: 2,
                      userInfo: [NSLocalizedDescriptionKey: "this model gives no word timings; call transcripts need a Parakeet TDT model"])
    }
}

// Parakeet TDT (v2, v3, 110M): the engine this helper was built around.
final class TdtEngine: SpeechEngine {
    var givesWordTimings: Bool { true }
    private let asr: AsrManager
    init(version: AsrModelVersion) async throws {
        let models = try await AsrModels.downloadAndLoad(version: version)
        asr = AsrManager(config: .default)
        try await asr.loadModels(models)
    }

    func transcribe(samples: [Float], language: Language?, terms: [String]) async throws -> String {
        // Only this engine gets the names boost, which needs the token
        // timings that TDT returns.
        let booster = terms.isEmpty ? nil : boosterLoader.current()
        var state = TdtDecoderState.make(decoderLayers: await asr.decoderLayerCount)
        let result = try await asr.transcribe(samples, decoderState: &state, language: language)
        if let booster {
            return await booster.boost(text: result.text, result: result, samples: samples, terms: terms)
        }
        return result.text
    }

    func transcribeFile(url: URL, language: Language?) async throws -> String {
        var state = TdtDecoderState.make(decoderLayers: await asr.decoderLayerCount)
        return try await asr.transcribe(url, decoderState: &state, language: language).text
    }

    func words(samples: [Float], language: Language?) async throws -> [TimedWord] {
        var state = TdtDecoderState.make(decoderLayers: await asr.decoderLayerCount)
        let result = try await asr.transcribe(samples, decoderState: &state, language: language)
        return buildWordTimings(from: result.tokenTimings ?? []).map {
            TimedWord(text: $0.word, start: $0.startTime, end: $0.endTime)
        }
    }
}

// Parakeet Unified 0.6B (English). Decodes in overlapping 15 s windows, so a
// long file needs no chunking here.
final class UnifiedEngine: SpeechEngine {
    private let manager = UnifiedAsrManager()
    init() async throws {
        try await manager.loadModels()
    }

    func transcribe(samples: [Float], language: Language?, terms: [String]) async throws -> String {
        try await manager.transcribe(samples)
    }

    func transcribeFile(url: URL, language: Language?) async throws -> String {
        try await manager.transcribe(try AudioConverter().resampleAudioFile(url))
    }
}

// Cohere Transcribe, q8 CoreML. The language is a required input to the
// model, so "auto" and languages Cohere lacks fall back to English.
final class CohereEngine: SpeechEngine {
    private let pipeline = CoherePipeline()
    private let models: CoherePipeline.LoadedModels

    init() async throws {
        let base = try FileManager.default
            .url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .appendingPathComponent("FluidAudio/Models")
        let target = base.appendingPathComponent("cohere-transcribe/q8")
        let needed = [
            ModelNames.CohereTranscribe.encoderCompiledFile,
            ModelNames.CohereTranscribe.decoderCacheExternalV2CompiledFile,
            ModelNames.CohereTranscribe.vocab,
        ]
        if needed.contains(where: { !FileManager.default.fileExists(atPath: target.appendingPathComponent($0).path) }) {
            try await ModelHub.download(.cohereTranscribeCoreml, to: base)
        }
        models = try await CoherePipeline.loadModels(encoderDir: target, decoderDir: target, vocabDir: target)
    }

    private func cohereLanguage(_ language: Language?) -> CohereAsrConfig.Language {
        CohereAsrConfig.Language(rawValue: language?.rawValue ?? "en") ?? .english
    }

    func transcribe(samples: [Float], language: Language?, terms: [String]) async throws -> String {
        try await pipeline.transcribeLong(audio: samples, models: models, language: cohereLanguage(language)).text
    }

    func transcribeFile(url: URL, language: Language?) async throws -> String {
        try await transcribe(samples: try AudioConverter().resampleAudioFile(url), language: language, terms: [])
    }
}

func modelArgument() -> String {
    let arguments = CommandLine.arguments
    if let flag = arguments.firstIndex(of: "--model"), flag + 1 < arguments.count {
        return arguments[flag + 1]
    }
    return "parakeet-v3"
}

let modelId = modelArgument()

elog("loading \(modelId) (CoreML) - the first run downloads the model from Hugging Face, which can take a few minutes")

let loaded = blocking { () -> Result<SpeechEngine, Error> in
    do {
        switch modelId {
        case "parakeet-v3": return .success(try await TdtEngine(version: .v3))
        case "parakeet-v2": return .success(try await TdtEngine(version: .v2))
        case "parakeet-tdt-ctc-110m": return .success(try await TdtEngine(version: .tdtCtc110m))
        case "parakeet-unified-en": return .success(try await UnifiedEngine())
        case "cohere-transcribe": return .success(try await CohereEngine())
        default:
            throw NSError(domain: "transcription-helper", code: 1,
                          userInfo: [NSLocalizedDescriptionKey: "unknown model \"\(modelId)\""])
        }
    } catch {
        return .failure(error)
    }
}

let engine: SpeechEngine
switch loaded {
case .success(let loadedEngine):
    engine = loadedEngine
case .failure(let error):
    emit(["event": "error", "message": "\(error)"])
    elog("model load failed: \(error)")
    exit(1)
}

// The CTC model for the names boost is optional and, on a first run, a second
// download, so it loads off the request path: the first dictation that
// carries a names list starts the load and is transcribed without the boost,
// and later ones use it once it is ready. A dictation with no names never
// loads it. If it cannot be fetched or loaded, dictation just goes on
// without the boost.
final class BoosterLoader: @unchecked Sendable {
    private let lock = NSLock()
    private var booster: NamesBooster?
    private var started = false

    private func install(_ loaded: NamesBooster) {
        lock.withLock { booster = loaded }
    }

    func current() -> NamesBooster? {
        let shouldLoad = lock.withLock { () -> Bool in
            defer { started = true }
            return !started
        }
        if shouldLoad {
            Task.detached { [self] in
                do {
                    let models = try await CtcModels.downloadAndLoad(variant: .ctc110m)
                    let tokenizer = try await CtcTokenizer.load(from: CtcModels.defaultCacheDirectory(for: .ctc110m))
                    install(NamesBooster(models: models, tokenizer: tokenizer))
                    elog("names boost ready")
                } catch {
                    elog("names boost unavailable: \(error)")
                }
            }
        }
        return lock.withLock { booster }
    }
}

let boosterLoader = BoosterLoader()

emit(["event": "ready"])
elog("ready")

// Shared by "transcribe" and "transcribeFile" (#253).
func languageHint(_ object: [String: Any]) -> Language? {
    guard let code = object["lang"] as? String, code != "auto" else { return nil }
    return Language(rawValue: code)
}

// MARK: - Call transcripts

// 5 minutes of audio per ASR call: long enough that a seam rarely lands
// mid-sentence, short enough that a dictation waits for one chunk at most.
let callChunkSamples = 5 * 60 * 16_000

// Call transcripts need word timings, which only TDT gives. Whichever model
// dictation uses, a call falls back to Parakeet v3 (loaded on first use and
// kept) rather than failing every call.
actor CallEngine {
    static let shared = CallEngine()
    private var fallback: SpeechEngine?
    func get() async throws -> SpeechEngine {
        if engine.givesWordTimings { return engine }
        if let fallback { return fallback }
        elog("\(modelId) gives no word timings; loading parakeet-v3 for call transcripts")
        let loaded = try await TdtEngine(version: .v3)
        fallback = loaded
        return loaded
    }
}

func callWords(samples: [Float], language: Language?) async throws -> [TimedWord] {
    let callEngine = try await CallEngine.shared.get()
    var words: [TimedWord] = []
    var offset = 0
    while offset < samples.count {
        let chunk = Array(samples[offset..<min(offset + callChunkSamples, samples.count)])
        // Not AudioShaping.shape: its 0.5 s lead pad would shift every word
        // time. The floor is the same, since a trailing sliver is below what
        // holds speech (and FluidAudio throws under 0.3 s).
        if chunk.count >= AudioShaping.minSpeechSamples {
            let seconds = Double(offset) / 16_000
            words += try await callEngine.words(samples: chunk, language: language).map {
                TimedWord(text: $0.text, start: $0.start + seconds, end: $0.end + seconds)
            }
        }
        offset += callChunkSamples
    }
    return words
}

func transcribeCall(micPath: String?, callPath: String, language: Language?) async throws
    -> (turns: [[String: Any]], speakers: Int)
{
    // One decoded track in memory at a time: a 2-hour track is ~460 MB of
    // Float. The diarizer reads the call file itself (memory-mapped, in
    // chunks), and the mic and call tracks are each decoded, transcribed and
    // released before the next.
    let spans: [SpeakerSpan]
    do {
        let diarizer = OfflineDiarizerManager()
        try await diarizer.prepareModels()
        do {
            spans = try await diarizer.process(URL(fileURLWithPath: callPath)).segments.map {
                SpeakerSpan(speaker: $0.speakerId, start: Double($0.startTimeSeconds), end: Double($0.endTimeSeconds))
            }
        } catch OfflineDiarizationError.noSpeechDetected {
            // The other side said nothing (or the tap caught nothing): the
            // mic track is still a transcript, so this must not fail the call.
            spans = []
        }
    }
    var mine: [TimedWord] = []
    if let micPath {
        let micSamples = try AudioConverter().resampleAudioFile(URL(fileURLWithPath: micPath))
        mine = try await callWords(samples: micSamples, language: language)
    }
    let callSamples = try AudioConverter().resampleAudioFile(URL(fileURLWithPath: callPath))
    let theirs = try await callWords(samples: callSamples, language: language)
    let turns = CallTurns.build(micWords: mine, callWords: theirs, spans: spans)
    return (turns.map { ["speaker": $0.speaker, "start": $0.start, "end": $0.end, "text": $0.text] },
            CallTurns.speakerLabels(for: spans).count)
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

        guard let decoded = AudioShaping.decodeWav(wav) else {
            emit(["id": id, "status": "error", "reason": "the WAV must be 16 kHz mono 16-bit PCM"])
            continue
        }
        let padded: [Float]
        switch AudioShaping.shape(decoded) {
        case .tooShort:
            emit(["id": id, "status": "ok", "text": "", "ms": 0])
            elog("ignored \(decoded.count) samples of audio, too short to hold speech")
            continue
        case .audio(let shaped):
            padded = shaped
        }

        let startedAt = Date()
        let outcome = blocking { () -> Result<String, Error> in
            do {
                return .success(try await engine.transcribe(samples: padded, language: language, terms: terms))
            } catch {
                return .failure(error)
            }
        }

        switch outcome {
        case .success(let text):
            let ms = Int(Date().timeIntervalSince(startedAt) * 1000)
            emit(["id": id, "status": "ok", "text": text, "ms": ms])
            elog("transcribed \(decoded.count) samples of audio in \(ms)ms")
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
                return .success(try await engine.transcribeFile(url: url, language: language))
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

    case "transcribeCall":
        // Two tracks of one call: the mic is "You", the call-app track is
        // split into Speaker 1..N. Runs in its own task, a chunk at a time,
        // so a push-to-talk dictation is served between chunks instead of
        // waiting for the whole call.
        guard let callPath = object["callPath"] as? String,
              FileManager.default.fileExists(atPath: callPath)
        else {
            emit(["id": id, "status": "error", "reason": "transcribeCall needs a \"callPath\" to an existing audio file"])
            continue
        }
        let micPath = object["micPath"] as? String
        if let micPath, !FileManager.default.fileExists(atPath: micPath) {
            emit(["id": id, "status": "error", "reason": "no file at \(micPath)"])
            continue
        }
        let language = languageHint(object)
        Task.detached {
            let startedAt = Date()
            do {
                let result = try await transcribeCall(micPath: micPath, callPath: callPath, language: language)
                let ms = Int(Date().timeIntervalSince(startedAt) * 1000)
                emit(["id": id, "status": "ok", "turns": result.turns, "speakers": result.speakers, "ms": ms])
                elog("transcribed a call (\(result.turns.count) turns, \(result.speakers) speakers) in \(ms)ms")
            } catch {
                emit(["id": id, "status": "error", "reason": "\(error)"])
                elog("call transcription failed: \(error)")
            }
        }

    default:
        emit(["id": id, "status": "error", "reason": "unknown command \"\(command)\""])
    }
}
