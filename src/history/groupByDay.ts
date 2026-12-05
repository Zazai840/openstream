import type { RecordingHistoryEntry } from "../openstreamBridge";

export type DayGroup<T extends { at: number } = RecordingHistoryEntry> = { label: string; entries: T[] };

function startOfDay(at: number): number {
  const date = new Date(at);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function dayLabel(at: number, now: number): string {
  const today = startOfDay(now);
  const day = startOfDay(at);
  if (day === today) return "Today";
  // Calendar days, not 24-hour steps: a clock change must not turn
  // yesterday into "two days ago".
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (day === yesterday.getTime()) return "Yesterday";
  return new Date(at).toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }),
  });
}

// Groups entries (newest first, as the store returns them) under Today,
// Yesterday and then dates, keeping their order.
export function groupByDay<T extends { at: number }>(entries: T[], now: number): DayGroup<T>[] {
  const groups: DayGroup<T>[] = [];
  for (const entry of entries) {
    const label = dayLabel(entry.at, now);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.entries.push(entry);
    else groups.push({ label, entries: [entry] });
  }
  return groups;
}
