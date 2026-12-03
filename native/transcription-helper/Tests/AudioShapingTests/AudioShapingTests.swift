import XCTest
@testable import AudioShaping

// Intent: OPEN-6 piece 1 - dictations are padded with 0.5 s of silence before
// and 0.3 s after, and audio under 0.3 s is no speech rather than an error.
final class AudioShapingTests: XCTestCase {
    private func wav(rate: Int = 16000, channels: Int = 1, bits: Int = 16, samples: [Int16]) -> Data {
        var data = Data()
        func put32(_ value: Int) { withUnsafeBytes(of: UInt32(value).littleEndian) { data.append(contentsOf: $0) } }
        func put16(_ value: Int) { withUnsafeBytes(of: UInt16(value).littleEndian) { data.append(contentsOf: $0) } }
        data.append(contentsOf: Array("RIFF".utf8)); put32(36 + samples.count * 2)
        data.append(contentsOf: Array("WAVEfmt ".utf8)); put32(16)
        put16(1); put16(channels); put32(rate); put32(rate * channels * bits / 8); put16(channels * bits / 8); put16(bits)
        data.append(contentsOf: Array("data".utf8)); put32(samples.count * 2)
        for sample in samples { withUnsafeBytes(of: sample.littleEndian) { data.append(contentsOf: $0) } }
        return data
    }

    func testDecodesSixteenBitSamplesToUnitRange() {
        let decoded = AudioShaping.decodeWav(wav(samples: [0, 16384, -32768, 32767]))
        XCTAssertEqual(decoded, [0, 0.5, -1, Float(32767) / 32768])
    }

    func testRejectsOtherRatesAndChannelCounts() {
        XCTAssertNil(AudioShaping.decodeWav(wav(rate: 44100, samples: [1, 2])))
        XCTAssertNil(AudioShaping.decodeWav(wav(channels: 2, samples: [1, 2])))
        XCTAssertNil(AudioShaping.decodeWav(Data("not a wav".utf8)))
    }

    func testPadsHalfASecondBeforeAndThreeTenthsAfter() {
        let speech = [Float](repeating: 0.25, count: 16000)
        guard case .audio(let padded) = AudioShaping.shape(speech) else { return XCTFail("one second is speech") }
        XCTAssertEqual(padded.count, 8000 + 16000 + 4800)
        XCTAssertEqual(padded[7999], 0)
        XCTAssertEqual(padded[8000], 0.25)
        XCTAssertEqual(padded[8000 + 15999], 0.25)
        XCTAssertEqual(padded[8000 + 16000], 0)
    }

    func testAudioUnderThreeTenthsOfASecondIsNoSpeech() {
        XCTAssertEqual(AudioShaping.shape([Float](repeating: 0.5, count: 4799)), .tooShort)
        XCTAssertEqual(AudioShaping.shape([]), .tooShort)
        guard case .audio = AudioShaping.shape([Float](repeating: 0.5, count: 4800)) else { return XCTFail("0.3 s is speech") }
    }
}
