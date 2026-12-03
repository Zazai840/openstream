import Foundation

// The capture window records 16 kHz mono 16-bit PCM. Parakeet drops leading
// speech when a clip starts abruptly, and FluidAudio throws on clips under
// 0.3 s, so a dictation is padded with silence and a clip too short to hold a
// word is reported as no speech instead of as an error.
public enum AudioShaping {
    public static let sampleRate = 16000
    public static let leadPadSamples = sampleRate / 2          // 0.5 s
    public static let tailPadSamples = sampleRate * 3 / 10     // 0.3 s
    public static let minSpeechSamples = sampleRate * 3 / 10   // 0.3 s

    public enum Shaped: Equatable {
        case tooShort
        case audio([Float])
    }

    public static func shape(_ samples: [Float]) -> Shaped {
        guard samples.count >= minSpeechSamples else { return .tooShort }
        return .audio(
            [Float](repeating: 0, count: leadPadSamples) + samples
                + [Float](repeating: 0, count: tailPadSamples))
    }

    /// Samples of a 16 kHz mono 16-bit PCM WAV, or nil for any other format.
    public static func decodeWav(_ wav: Data) -> [Float]? {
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
}
