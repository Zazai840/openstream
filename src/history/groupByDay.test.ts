// Source: the captain's plan for History - dictations grouped under Today,
// Yesterday and dates instead of one flat list.
import { describe, expect, it } from "vitest";
import type { RecordingHistoryEntry } from "../openstreamBridge";
import { groupByDay } from "./groupByDay";

function entry(id: string, at: Date): RecordingHistoryEntry {
  return { id, text: id, delivered: true, bundleId: null, reason: null, at: at.getTime() };
}

const NOW = new Date(2026, 8, 14, 15, 30); // Mon 14 Sep 2026, 15:30 local

describe("groupByDay", () => {
  it("puts today's and yesterday's dictations under those names, newest first", () => {
    const groups = groupByDay(
      [
        entry("a", new Date(2026, 8, 14, 14, 0)),
        entry("b", new Date(2026, 8, 14, 0, 5)),
        entry("c", new Date(2026, 8, 13, 23, 55)),
      ],
      NOW.getTime(),
    );
    expect(groups.map((g) => [g.label, g.entries.map((e) => e.id)])).toEqual([
      ["Today", ["a", "b"]],
      ["Yesterday", ["c"]],
    ]);
  });

  it("labels an older day with its weekday and date", () => {
    const [group] = groupByDay([entry("d", new Date(2026, 8, 9, 10, 0))], NOW.getTime());
    expect(group.label).toBe(
      new Date(2026, 8, 9).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }),
    );
    expect(group.label).toMatch(/9/);
  });

  it("adds the year to a date from another year", () => {
    const [group] = groupByDay([entry("e", new Date(2025, 11, 30, 9, 0))], NOW.getTime());
    expect(group.label).toContain("2025");
  });

  it("returns no groups for no dictations", () => {
    expect(groupByDay([], NOW.getTime())).toEqual([]);
  });
});
