import XCTest
@testable import CallTurns

// Intent: OPEN-43 - ordered turns labelled You and Speaker 1..N.
final class CallTurnsTests: XCTestCase {
    private func w(_ t: String, _ s: Double, _ e: Double) -> TimedWord { TimedWord(text: t, start: s, end: e) }

    func testInterleavesYouAndSpeakersInTimeOrder() {
        let turns = CallTurns.build(
            micWords: [w("hi", 3, 3.4), w("there", 3.5, 4)],
            callWords: [w("hello", 0, 0.5), w("again", 6, 6.5), w("yes", 9, 9.5)],
            spans: [
                SpeakerSpan(speaker: "S7", start: 0, end: 1),
                SpeakerSpan(speaker: "S2", start: 5.8, end: 7),
                SpeakerSpan(speaker: "S7", start: 8.8, end: 10),
            ])
        XCTAssertEqual(turns.map(\.speaker), ["Speaker 1", "You", "Speaker 2", "Speaker 1"])
        XCTAssertEqual(turns.map(\.text), ["hello", "hi there", "again", "yes"])
    }

    func testWordInGapGoesToNearestSpan() {
        let turns = CallTurns.build(
            micWords: [], callWords: [w("x", 4.9, 5.1)],
            spans: [SpeakerSpan(speaker: "A", start: 0, end: 4), SpeakerSpan(speaker: "B", start: 5.5, end: 8)])
        XCTAssertEqual(turns.first?.speaker, "Speaker 2")
    }

    func testLongPauseSplitsSameSpeakerTurn() {
        let turns = CallTurns.build(micWords: [w("a", 0, 1), w("b", 1.2, 2), w("c", 10, 11)], callWords: [], spans: [])
        XCTAssertEqual(turns.map(\.text), ["a b", "c"])
    }

    // Measured on a real recording: "mouth." came back as 9.68-14.72 s.
    func testStretchedWordDoesNotHidePause() {
        let turns = CallTurns.build(micWords: [w("mouth.", 9.68, 14.72), w("How", 15.28, 15.76)], callWords: [], spans: [])
        XCTAssertEqual(turns.map(\.text), ["mouth.", "How"])
    }

    func testNoSpansKeepsCallWordsAsSpeaker1() {
        let turns = CallTurns.build(micWords: [], callWords: [w("hello", 0, 1)], spans: [])
        XCTAssertEqual(turns, [Turn(speaker: "Speaker 1", start: 0, end: 1, text: "hello")])
    }

    // OPEN-133: a call whose app track has no speech still yields the mic
    // track as "You" (no call words, no spans).
    func testSilentCallTrackStillGivesMicTurns() {
        let turns = CallTurns.build(micWords: [w("hello", 0, 1)], callWords: [], spans: [])
        XCTAssertEqual(turns, [Turn(speaker: "You", start: 0, end: 1, text: "hello")])
    }
}
