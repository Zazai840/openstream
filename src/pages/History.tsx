import { useEffect, useMemo, useState } from "react";
import type { RecordingHistoryEntry, StoredSettings } from "../openstreamBridge";
import type { Navigate } from "../nav";
import KeyCaps from "../components/KeyCaps";
import PageFrame from "../components/PageFrame";
import { ClockIcon } from "../components/Icons";
import { groupByDay } from "../history/groupByDay";

function retentionSummary(retentionDays: number, maxEntries: number): string {
  const countPart = `your last ${maxEntries}`;
  if (retentionDays === 0) return `You keep ${countPart} forever, and they stay on this Mac.`;
  const timePart = retentionDays === 1 ? "1 day" : `${retentionDays} days`;
  return `You keep ${countPart} for ${timePart}, and they stay on this Mac.`;
}

function formatTime(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export default function History({ navigate }: { navigate: Navigate }) {
  const [entries, setEntries] = useState<RecordingHistoryEntry[] | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmingClear, setConfirmingClear] = useState(false);
  // #264: only for the line under the title - the retention policy itself is
  // enforced in the main process regardless of whether this text loaded.
  const [settings, setSettings] = useState<StoredSettings | null>(null);
  const [appNames, setAppNames] = useState<Record<string, string | null>>({});

  useEffect(() => {
    window.openstream.recordingHistory.get().then(setEntries);
    return window.openstream.onRecordingHistory(setEntries);
  }, []);

  useEffect(() => {
    window.openstream.settings.get().then(setSettings);
  }, []);

  // Names are looked up once per app, as dictations to new apps appear.
  useEffect(() => {
    if (!entries) return;
    const unknown = [
      ...new Set(entries.flatMap((entry) => (entry.bundleId && !(entry.bundleId in appNames) ? [entry.bundleId] : []))),
    ];
    if (unknown.length === 0) return;
    let active = true;
    window.openstream.recordingHistory.getAppNames(unknown).then((names) => {
      if (active) setAppNames((current) => ({ ...current, ...names }));
    });
    return () => {
      active = false;
    };
  }, [entries, appNames]);

  const groups = useMemo(() => (entries ? groupByDay(entries, Date.now()) : []), [entries]);

  function copy(entry: RecordingHistoryEntry, which: "text" | "original" = "text") {
    const key = which === "original" ? `${entry.id}:original` : entry.id;
    window.openstream.recordingHistory.copy(which === "original" ? (entry.original ?? "") : entry.text).then((ok) => {
      if (!ok) return;
      setCopiedId(key);
      setTimeout(() => setCopiedId((current) => (current === key ? null : current)), 1500);
    });
  }

  function remove(id: string) {
    window.openstream.recordingHistory.remove(id).then(setEntries);
  }

  function clearAll() {
    setConfirmingClear(false);
    window.openstream.recordingHistory.clear().then(setEntries);
  }

  return (
    <PageFrame
      title="History"
      lede={
        <>
          {settings ? retentionSummary(settings.historyRetentionDays, settings.historyMaxEntries) : "Your recent dictations, saved on this Mac."}{" "}
          <button type="button" className="linkbtn" onClick={() => navigate("settings", "history")}>
            Change
          </button>
        </>
      }
    >
      {entries === null ? (
        <p className="hint">Loading…</p>
      ) : entries.length === 0 ? (
        <div className="card">
          <div className="empty">
            <ClockIcon />
            <span>
              Nothing here yet. Hold {settings ? <KeyCaps hotkey={settings.hotkey} /> : "your shortcut"} and speak, and your next
              dictation shows up here.
            </span>
          </div>
        </div>
      ) : (
        <>
          {groups.map((group) => (
            <section className="group" key={group.label}>
              <h2>{group.label}</h2>
              <div className="card">
                {group.entries.map((entry) => (
                  <div className="row history-row" key={entry.id}>
                    <span className="row-label">
                      <div className="history-row__text">{entry.text}</div>
                      <small>
                        {formatTime(entry.at)}
                        {entry.bundleId ? ` · ${appNames[entry.bundleId] ?? entry.bundleId}` : ""}
                        {!entry.delivered && (
                          <span className="history-row__held">
                            {" "}
                            · Not placed — {entry.reason ?? "couldn’t be delivered"}
                          </span>
                        )}
                      </small>
                    </span>
                    {entry.original && (
                      <button type="button" className="linkbtn" onClick={() => copy(entry, "original")}>
                        {copiedId === `${entry.id}:original` ? "Copied" : "Copy original"}
                      </button>
                    )}
                    <button type="button" className="linkbtn linkbtn--acc" onClick={() => copy(entry)}>
                      {copiedId === entry.id ? "Copied" : "Copy"}
                    </button>
                    <button
                      type="button"
                      className="linkbtn history-row__remove"
                      onClick={() => remove(entry.id)}
                      aria-label="Remove from history"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </section>
          ))}

          <div className="history-clear">
            {confirmingClear ? (
              <>
                <span>
                  Clear all {entries.length} {entries.length === 1 ? "dictation" : "dictations"}?
                </span>
                <button type="button" className="linkbtn linkbtn--danger" onClick={clearAll}>
                  Clear history
                </button>
                <button type="button" className="linkbtn" onClick={() => setConfirmingClear(false)}>
                  Cancel
                </button>
              </>
            ) : (
              <button type="button" className="linkbtn linkbtn--quiet" onClick={() => setConfirmingClear(true)}>
                Clear history
              </button>
            )}
          </div>
        </>
      )}
    </PageFrame>
  );
}
