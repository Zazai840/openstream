// Source: the captain's pick of "C Today" for Home - the day's word count from
// local History, with the last dictations stacked behind it.
import { describe, expect, it } from "vitest";
import type { RecordingHistoryEntry } from "../openstreamBridge";
import { todaySummary } from "./wordsToday";

function entry(text: string, at: Date): RecordingHistoryEntry {
  return { id: `${at.getTime()}`, text, delivered: true, bundleId: null, reason: null, at: at.getTime() };
}

const NOW = new Date(2026, 8, 14, 15, 30).getTime(); // Mon 14 Sep 2026, 15:30 local

describe("todaySummary", () => {
  it("counts words since local midnight and ignores yesterday", () => {
    const { words } = todaySummary(
      [
        entry("Remind me to send the invoice", new Date(2026, 8, 14, 9, 0)),
        entry("Can we move the review to Thursday?", new Date(2026, 8, 14, 0, 1)),
        entry("Said last night", new Date(2026, 8, 13, 23, 59)),
      ],
      NOW,
    );
    expect(words).toBe(6 + 7);
  });

  it("returns the last three of today's texts, newest last", () => {
    const { latest } = todaySummary(
      [
        entry("one", new Date(2026, 8, 14, 8, 0)),
        entry("two", new Date(2026, 8, 14, 9, 0)),
        entry("three", new Date(2026, 8, 14, 10, 0)),
        entry("four", new Date(2026, 8, 14, 11, 0)),
      ],
      NOW,
    );
    expect(latest).toEqual(["two", "three", "four"]);
  });

  it("is empty when nothing was dictated today", () => {
    expect(todaySummary([entry("old", new Date(2026, 8, 1, 9, 0))], NOW)).toEqual({ words: 0, latest: [] });
  });
});
