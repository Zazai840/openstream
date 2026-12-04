import Foundation

// Pure turn-building for a two-track call, apart from FluidAudio so a test
// can run it without the models.

public struct TimedWord: Equatable, Sendable {
    public let text: String
    public let start: Double
    public let end: Double
    public init(text: String, start: Double, end: Double) {
        self.text = text
        self.start = start
        self.end = end
    }
}

public struct SpeakerSpan: Equatable, Sendable {
    public let speaker: String
    public let start: Double
    public let end: Double
    public init(speaker: String, start: Double, end: Double) {
        self.speaker = speaker
        self.start = start
        self.end = end
    }
}

public struct Turn: Equatable, Sendable {
    public let speaker: String
    public let start: Double
    public let end: Double
    public let text: String
    public init(speaker: String, start: Double, end: Double, text: String) {
        self.speaker = speaker
        self.start = start
        self.end = end
        self.text = text
    }
}

public enum CallTurns {
    public static let you = "You"

    // A silence this long inside one speaker's words starts a new turn.
    public static let turnGapSeconds = 2.0

    // The model stretches the last word before a silence across it (a 0.7 s
    // word came back 5 s long), which would hide every pause from the gap rule.
    public static let maxWordSeconds = 1.0

    // The diarizer's ids are arbitrary strings; people read "Speaker 1" for
    // whoever spoke first on the call-app track.
    public static func speakerLabels(for spans: [SpeakerSpan]) -> [String: String] {
        var labels: [String: String] = [:]
        for span in spans.sorted(by: { $0.start < $1.start }) where labels[span.speaker] == nil {
            labels[span.speaker] = "Speaker \(labels.count + 1)"
        }
        return labels
    }

    // A word belongs to the span holding its midpoint; a word in a gap between
    // spans (the diarizer trims silence) goes to the nearest one.
    static func speaker(of word: TimedWord, in spans: [SpeakerSpan]) -> String? {
        let mid = (word.start + word.end) / 2
        func distance(_ span: SpeakerSpan) -> Double {
            mid < span.start ? span.start - mid : (mid > span.end ? mid - span.end : 0)
        }
        return spans.min(by: { distance($0) < distance($1) })?.speaker
    }

    static func group(_ rawWords: [(word: TimedWord, speaker: String)]) -> [Turn] {
        let words = rawWords.map { raw in
            (word: TimedWord(text: raw.word.text, start: raw.word.start, end: min(raw.word.end, raw.word.start + maxWordSeconds)),
             speaker: raw.speaker)
        }
        var turns: [Turn] = []
        var current: (speaker: String, start: Double, end: Double, words: [String])?
        func flush() {
            if let c = current {
                turns.append(Turn(speaker: c.speaker, start: c.start, end: c.end, text: c.words.joined(separator: " ")))
            }
            current = nil
        }
        for (word, speaker) in words {
            if let c = current, c.speaker == speaker, word.start - c.end <= turnGapSeconds {
                current = (speaker, c.start, max(c.end, word.end), c.words + [word.text])
            } else {
                flush()
                current = (speaker, word.start, word.end, [word.text])
            }
        }
        flush()
        return turns
    }

    // Mic words are all "You"; call-app words take their diarized speaker.
    // With no spans (the diarizer found no speech) the call words are one
    // "Speaker 1" rather than dropped.
    public static func build(micWords: [TimedWord], callWords: [TimedWord], spans: [SpeakerSpan]) -> [Turn] {
        let labels = speakerLabels(for: spans)
        let callLabelled = callWords.sorted { $0.start < $1.start }.map { word in
            (word: word, speaker: speaker(of: word, in: spans).flatMap { labels[$0] } ?? "Speaker 1")
        }
        let mine = micWords.sorted { $0.start < $1.start }.map { (word: $0, speaker: you) }
        return (group(mine) + group(callLabelled)).sorted { $0.start < $1.start }
    }
}
