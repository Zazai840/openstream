import { useEffect, useState } from "react";
import type { AppHealth, GrantState, ModelHealth, RecordingHistoryEntry, StoredSettings } from "../openstreamBridge";
import { todaySummary } from "../history/wordsToday";
import type { Navigate } from "../nav";
import KeyCaps from "../components/KeyCaps";
import PageFrame from "../components/PageFrame";
import StatusPill, { type PillTone } from "../components/StatusPill";
import {
  ChevronDownIcon,
  InputMonitorIcon,
  MicIcon,
  ShieldIcon,
  WaveformIcon,
} from "../components/Icons";

const HEALTH_POLL_MS = 4000;
const DETAILS_KEY = "openstream.home.systemExpanded";

function loadExpanded(): boolean {
  try {
    return window.localStorage.getItem(DETAILS_KEY) === "1";
  } catch {
    return false;
  }
}

function saveExpanded(value: boolean) {
  try {
    window.localStorage.setItem(DETAILS_KEY, value ? "1" : "0");
  } catch {
    // A locked-down renderer can throw on localStorage; the toggle still
    // works for the session, it just won't be remembered.
  }
}

function grantPill(state: GrantState): { tone: PillTone; label: string } {
  switch (state) {
    case "granted":
      return { tone: "ok", label: "Granted" };
    case "missing":
      return { tone: "err", label: "Not granted" };
    case "pending":
      return { tone: "wait", label: "Not asked yet" };
    default:
      return { tone: "muted", label: "Unknown" };
  }
}

function modelPill(state: ModelHealth): { tone: PillTone; label: string } {
  switch (state) {
    case "ready":
      return { tone: "ok", label: "Ready" };
    case "failed":
      return { tone: "err", label: "Not running" };
    case "asleep":
      return { tone: "muted", label: "Asleep" };
    default:
      return { tone: "wait", label: "Starting…" };
  }
}

type Activity = "idle" | "recording" | "transcribing";

export default function Home({ navigate }: { navigate: Navigate }) {
  const [settings, setSettings] = useState<StoredSettings | null>(null);
  const [health, setHealth] = useState<AppHealth | null>(null);
  const [expanded, setExpanded] = useState(loadExpanded);
  const [activity, setActivity] = useState<Activity>("idle");
  const [entries, setEntries] = useState<RecordingHistoryEntry[]>([]);

  useEffect(() => {
    window.openstream.settings.get().then(setSettings);
  }, []);

  // Today's count comes from History, so it stays empty when History keeps nothing.
  useEffect(() => {
    window.openstream.recordingHistory.get().then(setEntries);
    return window.openstream.onRecordingHistory(setEntries);
  }, []);

  useEffect(() => window.openstream.onDictationState((state) => setActivity(state as Activity)), []);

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
    // wait out the poll interval to show it.
    const unsubscribe = window.openstream.onHealthChanged(poll);
    return () => {
      active = false;
      clearInterval(timer);
      unsubscribe();
    };
  }, []);

  const restartFailedModels = () => {
    if (!health) return;
    const roles = (["transcription", "rewrite"] as const).filter(
      (role) => health[role === "transcription" ? "transcriptionModel" : "rewriteModel"] === "failed",
    );
    Promise.all(roles.map((role) => window.openstream.app.restartModel(role))).then(() =>
      window.openstream.app.getHealth().then(setHealth),
    );
  };

  type Row = {
    icon: JSX.Element;
    label: string;
    sub?: string;
    pill: { tone: PillTone; label: string };
  };
  const rows: Row[] = health
    ? [
        {
          icon: <ShieldIcon className="row-icon" />,
          label: "Accessibility",
          pill: grantPill(health.permissions.accessibility),
        },
        {
          icon: <InputMonitorIcon className="row-icon" />,
          label: "Input Monitoring",
          pill: grantPill(health.permissions.inputMonitoring),
        },
        {
          icon: <MicIcon className="row-icon" />,
          label: "Microphone",
          pill: grantPill(health.permissions.microphone),
        },
        {
          icon: <WaveformIcon className="row-icon" />,
          label: "Transcription model",
          sub: "Local · Parakeet on the Neural Engine",
          pill: modelPill(health.transcriptionModel),
        },
        {
          icon: <WaveformIcon className="row-icon" />,
          label: "Rewrite model",
          sub: "Local · paragraph breaks",
          pill: modelPill(health.rewriteModel),
        },
      ]
    : [];

  const transcriptionFailed = health?.transcriptionModel === "failed";
  const modelFailed = health && (transcriptionFailed || health.rewriteModel === "failed");
  const modelsAsleep =
    health && health.transcriptionModel === "asleep" && health.rewriteModel === "asleep";
  const permissionsNeedAttention =
    health && (health.permissions.accessibility !== "granted" || health.permissions.inputMonitoring === "missing");
  const ready =
    health &&
    !permissionsNeedAttention &&
    health.transcriptionModel === "ready" &&
    health.rewriteModel === "ready";

  // A problem is the whole screen: one panel, one button, nothing else.
  if (health && permissionsNeedAttention) {
    const missing = health.permissions.accessibility !== "granted" ? "Accessibility" : "Input Monitoring";
    return (
      <ProblemPanel
        title="OpenStream can’t type for you yet"
        text={`Turn on ${missing} so your words reach the cursor.`}
        action="Turn it on"
        onAction={() => navigate("permissions")}
      />
    );
  }
  if (modelFailed) {
    return (
      <ProblemPanel
        title={transcriptionFailed ? "The speech model stopped" : "The text polish model stopped"}
        text={
          transcriptionFailed
            ? "Restart it and you’re back to dictating."
            : "Restart it to get your paragraph breaks back."
        }
        action="Restart"
        onAction={restartFailedModels}
      />
    );
  }

  const today = todaySummary(entries, Date.now());

  const holdPanel = (
    <section className="card hold" aria-labelledby="hold-label">
      {settings ? <KeyCaps hotkey={settings.hotkey} large pressed={activity === "recording"} /> : <span className="hint">Loading…</span>}
      <div className="hold__body">
        <div className="card-label" id="hold-label">
          Hold to talk
        </div>
        <p className="hold__hint">
          Press <kbd className="keycap">esc</kbd> to cancel a recording.
        </p>
        <button type="button" className="btn btn--primary" onClick={() => navigate("settings", "dictation")}>
          Change shortcut
        </button>
      </div>
    </section>
  );

  const todayBlock = today.words > 0 && (
    <section className="today" aria-label="Today">
      <div>
        <div className="today__num">{today.words.toLocaleString()}</div>
        <div className="today__label">{today.words === 1 ? "word" : "words"} you’ve dictated today</div>
      </div>
      <div className="today__stack" aria-hidden="true">
        {today.latest.map((text, index) => (
          <div key={index}>{text}</div>
        ))}
      </div>
    </section>
  );

  const systemCard = (
    <div className="card">
      <div className="card-label">System</div>
      {modelsAsleep ? (
        <div className="row">
          <span className="row-label">
            Models asleep to save memory<small>The next dictation wakes them, after a short pause.</small>
          </span>
          <StatusPill tone="muted" label="Asleep" />
        </div>
      ) : ready ? (
        <button
          type="button"
          className="row row--disclosure"
          aria-expanded={expanded}
          onClick={() => {
            const next = !expanded;
            setExpanded(next);
            saveExpanded(next);
          }}
        >
          <span className="row-label">Everything is ready</span>
          <StatusPill tone="ok" label="All set" />
          <ChevronDownIcon className="disclosure-chevron" />
        </button>
      ) : (
        <div className="row">
          <span className="row-label">{health ? "Getting ready…" : "Checking…"}</span>
          {health && <StatusPill tone="wait" label="Starting" />}
        </div>
      )}
      {(expanded || !ready) &&
        rows.map((row) => (
          <div className="row" key={row.label}>
            {row.icon}
            <span className="row-label">
              {row.label}
              {row.sub && <small>{row.sub}</small>}
            </span>
            <StatusPill tone={row.pill.tone} label={row.pill.label} />
          </div>
        ))}
    </div>
  );

  return (
    <PageFrame
      title={
        activity === "recording"
          ? "Listening…"
          : activity === "transcribing"
            ? "Writing your words…"
            : ready
              ? "You’re all set"
              : "Getting ready…"
      }
      lede={
        activity === "recording"
          ? "Let go when you’re done."
          : activity === "transcribing"
            ? "They’ll land at your cursor in a moment."
            : "Hold the key in any app and talk. Your words appear where you type."
      }
    >
      {todayBlock}
      {holdPanel}
      {systemCard}
    </PageFrame>
  );
}

function ProblemPanel({
  title,
  text,
  action,
  onAction,
}: {
  title: string;
  text: string;
  action: string;
  onAction: () => void;
}) {
  return (
    <main className="page page--problem">
      <section className="problem" role="alert">
        <h1>{title}</h1>
        <p>{text}</p>
        <button type="button" className="btn btn--primary" onClick={onAction}>
          {action}
        </button>
      </section>
    </main>
  );
}
