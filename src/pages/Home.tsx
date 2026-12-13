import { useEffect, useRef, useState } from "react";
import type { AppHealth, RecordingHistoryEntry } from "../openstreamBridge";
import { todaySummary } from "../history/wordsToday";
import { firstProblem, litNodes, nodeStates, PIPELINE, relativeTime, wordCount, type Problem } from "../homeHealth";
import { useShortcutChange } from "../HotkeySettings";
import { hotkeyParts } from "../hotkey/keycodeMap";
import KeyCaps from "../components/KeyCaps";
import PageFrame from "../components/PageFrame";
import Pipeline from "../components/Pipeline";

const HEALTH_POLL_MS = 4000;
// How long Home keeps saying "It works" after a dictation landed, and how long
// the typing check stays lit.
const LANDED_MS = 6000;
const LIT_MS = 1500;

type Activity = "idle" | "recording" | "transcribing";
type Landed = { words: number; seconds: number; delivered: boolean };

export default function Home() {
  const shortcut = useShortcutChange();
  const [health, setHealth] = useState<AppHealth | null>(null);
  const [activity, setActivity] = useState<Activity>("idle");
  const [entries, setEntries] = useState<RecordingHistoryEntry[]>([]);
  const [appName, setAppName] = useState<string | null>(null);
  const [landed, setLanded] = useState<Landed | null>(null);
  const [landing, setLanding] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  // The newest entry when the current dictation began: a different one
  // afterwards is this dictation landing. startedAt times the writing.
  const baseline = useRef<{ id: string | null; writingAt: number } | null>(null);
  const newestId = useRef<string | null>(null);

  // Today's count comes from History, so it stays empty when History keeps nothing.
  useEffect(() => {
    window.openstream.recordingHistory.get().then(setEntries);
    return window.openstream.onRecordingHistory(setEntries);
  }, []);

  const newest = entries.reduce<RecordingHistoryEntry | null>((best, entry) => (!best || entry.at > best.at ? entry : best), null);
  newestId.current = newest?.id ?? null;

  useEffect(() => {
    const bundleId = newest?.bundleId;
    if (!bundleId) return setAppName(null);
    window.openstream.recordingHistory.getAppNames([bundleId]).then((names) => setAppName(names[bundleId] ?? null));
  }, [newest?.bundleId]);

  useEffect(
    () =>
      window.openstream.onDictationState((state) => {
        setActivity(state as Activity);
        if (state === "recording") {
          baseline.current = { id: newestId.current, writingAt: 0 };
          setLanded(null);
        } else if (state === "transcribing" && baseline.current) {
          baseline.current.writingAt = Date.now();
        }
      }),
    [],
  );

  // A new newest entry after a press is that dictation landing (or being held).
  useEffect(() => {
    const started = baseline.current;
    if (!started || !newest || newest.id === started.id) return;
    baseline.current = null;
    setLanded({
      words: wordCount(newest.text),
      seconds: started.writingAt ? (Date.now() - started.writingAt) / 1000 : 0,
      delivered: newest.delivered,
    });
    setLanding(true);
    setNow(Date.now());
    const lit = setTimeout(() => setLanding(false), LIT_MS);
    const done = setTimeout(() => setLanded(null), LANDED_MS);
    return () => {
      clearTimeout(lit);
      clearTimeout(done);
    };
  }, [newest]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    const poll = () => {
      window.openstream.app.getHealth().then((next) => {
        if (active) setHealth(next);
      });
    };
    poll();
    const timer = setInterval(poll, HEALTH_POLL_MS);
    // #254: main pushes this on a crash loop / recovery so the panel doesn't
    // wait out the poll interval to show it. A grant pushes it too, which
    // returns Home from a permission problem without waiting for the poll.
    const unsubscribe = window.openstream.onHealthChanged(poll);
    return () => {
      active = false;
      clearInterval(timer);
      unsubscribe();
    };
  }, []);

  const fix = (problem: Problem) => {
    if (!health) return;
    if (problem.fix.kind === "request") {
      window.openstream.app.requestPermission(problem.fix.key).then(() => window.openstream.app.getHealth().then(setHealth));
      return;
    }
    const roles = (["transcription", "rewrite"] as const).filter(
      (role) => health[role === "transcription" ? "transcriptionModel" : "rewriteModel"] === "failed",
    );
    Promise.all(roles.map((role) => window.openstream.app.restartModel(role))).then(() =>
      window.openstream.app.getHealth().then(setHealth),
    );
  };

  const problem = health ? firstProblem(health) : null;
  // A problem is the whole screen: the checks, what stopped, one button.
  if (health && problem) {
    const states = nodeStates(health);
    return (
      <main className="page page--problem">
        <section className="problem" role="alert">
          <h1>{problem.title}</h1>
          <p>{problem.text}</p>
          {problem.node && <Pipeline states={states} />}
          <button type="button" className="btn btn--primary" onClick={() => fix(problem)}>
            {problem.action}
          </button>
        </section>
      </main>
    );
  }

  const states = health ? nodeStates(health) : null;
  const starting = !states || PIPELINE.some((node) => states[node] === "waiting");
  const keyName = shortcut.shortcut ? hotkeyParts(shortcut.shortcut).join(" ") : "your key";
  const today = todaySummary(entries, now);

  let title = starting ? "Getting ready…" : `Hold ${keyName} to check it`;
  let lede = starting ? "Waiting for the speech model to start." : "Four things have to work. All four are on.";
  if (activity === "recording") {
    title = "Listening…";
    lede = "Let go when you’re done.";
  } else if (activity === "transcribing") {
    title = "Writing your words…";
    lede = "They’ll land at your cursor in a moment.";
  } else if (landed) {
    title = landed.delivered ? "It works" : "It was written, not placed";
    lede = landed.delivered
      ? `${landed.words} ${landed.words === 1 ? "word" : "words"}, written in ${landed.seconds.toFixed(1)} seconds, typed where your cursor was.`
      : "There was nowhere to type, so the words are on your clipboard.";
  }

  return (
    <PageFrame title={title} lede={lede}>
      <Pipeline states={states ?? { shortcut: "waiting", microphone: "waiting", speech: "waiting", typing: "waiting" }} lit={litNodes(activity, landing)} />

      <section className="card check" aria-label="Try it">
        {shortcut.shortcut ? <KeyCaps hotkey={shortcut.shortcut} large pressed={activity === "recording"} /> : <span className="hint">Loading…</span>}
        <textarea
          className="perm-tryout__field"
          rows={3}
          aria-label="Try it: click here, hold your shortcut and say something"
          placeholder={`Click here, hold ${keyName} and say something. Your words appear here.`}
        />
      </section>

      <div className="today-line">
        {today.words > 0 && (
          <p>
            <b className="today-line__num">{today.words.toLocaleString()}</b> {today.words === 1 ? "word" : "words"} today
            {newest && ` · last landed ${relativeTime(newest.at, now)}${appName ? ` in ${appName}` : ""}`}
          </p>
        )}
        <button type="button" className="btn" onClick={shortcut.change} disabled={shortcut.recording || shortcut.pending}>
          {shortcut.recording ? "Press a key…" : "Change key"}
        </button>
      </div>
      {shortcut.recording && (
        <p className="hint" role="status">
          Press the key you want, or Esc to keep {keyName}.
        </p>
      )}
      {shortcut.error && <p className="setting-error">{shortcut.error}</p>}
    </PageFrame>
  );
}
