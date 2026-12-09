import type { RecordingHistoryEntry } from "../openstreamBridge";

// Home's "Today": the words dictated since local midnight, counted from the
// text kept in History (nothing is stored separately), and the latest
// dictations to stack behind that number, newest last so it sits on top.
export function todaySummary(
  entries: RecordingHistoryEntry[],
  now: number,
  stackSize = 3,
): { words: number; latest: string[] } {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const today = entries.filter((entry) => entry.at >= midnight.getTime() && entry.at <= now);
  const words = today.reduce((sum, entry) => sum + (entry.text.trim() ? entry.text.trim().split(/\s+/).length : 0), 0);
  const latest = [...today]
    .sort((a, b) => b.at - a.at)
    .slice(0, stackSize)
    .reverse()
    .map((entry) => entry.text);
  return { words, latest };
}
