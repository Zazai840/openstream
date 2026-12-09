import { useEffect, useState } from "react";
import type { GrantState, PermissionKey, PermissionVerdict, SetupProgress } from "../openstreamBridge";
import type { StoredHotkey } from "../hotkey/captureHotkey";
import KeyCaps from "../components/KeyCaps";
import PageFrame from "../components/PageFrame";
import StatusPill, { type PillTone } from "../components/StatusPill";
import { InputMonitorIcon, MicIcon, ShieldIcon } from "../components/Icons";
import { onboardingSteps, readyToTryOut, type Step } from "../onboarding";

const ICONS: Record<PermissionKey, (props: { className?: string }) => JSX.Element> = {
  accessibility: ShieldIcon,
  inputMonitoring: InputMonitorIcon,
  microphone: MicIcon,
  systemAudio: MicIcon,
};

const TITLES: Record<PermissionKey, string> = {
  accessibility: "Accessibility",
  inputMonitoring: "Input Monitoring",
  microphone: "Microphone",
  systemAudio: "System Audio Recording (optional)",
};

const EXPLAIN: Record<PermissionKey, string> = {
  accessibility: "Lets OpenStream place your words at the cursor.",
  inputMonitoring: "Lets the push-to-talk shortcut work in every app.",
  microphone: "Lets OpenStream hear you.",
  systemAudio: "Lets OpenStream record the other side of a call, only after you press Transcribe on a call prompt.",
};

function pill(state: GrantState): { tone: PillTone; label: string } {
  switch (state) {
    case "granted":
      return { tone: "ok", label: "Granted" };
    case "missing":
      return { tone: "err", label: "Not granted" };
    case "pending":
      return { tone: "wait", label: "Not asked yet" };
    default:
      return { tone: "muted", label: "Not granted" };
  }
}

function mib(bytes: number) {
  return `${Math.round(bytes / 1_048_576)} MB`;
}

function ModelsRow({ step, progress }: { step: Step; progress: SetupProgress | null }) {
  const [retrying, setRetrying] = useState(false);
  const error = progress?.phase === "error" ? progress.message : null;
  const downloading = progress && "role" in progress ? progress : null;
  const pct =
    downloading && downloading.total
      ? Math.min(100, Math.round(((downloading.received ?? 0) / downloading.total) * 100))
      : null;
  return (
    <div className="perm-item" data-granted={step.status === "done"}>
      <div className="perm-item__body">
        <div className="perm-item__title">Text polish model (optional)</div>
        <p className="perm-item__why">
          {error
            ? "The download failed. Dictation still works; check your connection and try again."
            : "A one-time download of about 1.1 GB. Dictation works without it; long dictations get punctuation fixes and paragraph breaks once it arrives. Everything runs on your Mac."}
        </p>
        {error ? (
          <p className="error-text">{error}</p>
        ) : (
          step.status !== "done" && (
            <>
              <div className="progress">
                <div
                  className={`progress__fill${downloading ? "" : " progress__fill--indeterminate"}`}
                  style={downloading ? { width: `${pct ?? 4}%` } : undefined}
                />
              </div>
              {downloading?.phase === "download" && (
                <div className="setup-item__meta mono">
                  {mib(downloading.received ?? 0)} / {mib(downloading.total ?? downloading.bytes)}
                </div>
              )}
            </>
          )
        )}
      </div>
      <div className="perm-item__action">
        {step.status === "done" ? (
          <StatusPill tone="ok" label="Ready" />
        ) : error ? (
          <button
            type="button"
            className="btn btn--primary"
            disabled={retrying}
            onClick={() => {
              setRetrying(true);
              window.openstream.app.retryModelDownload().finally(() => setRetrying(false));
            }}
          >
            {retrying ? "Retrying…" : "Try again"}
          </button>
        ) : (
          <StatusPill tone="wait" label={pct !== null ? `${pct}%` : "Preparing"} />
        )}
      </div>
    </div>
  );
}

function PermissionRow({ permission, state, step }: { permission: PermissionKey; state: GrantState; step: Step }) {
  const [asking, setAsking] = useState(false);
  const Icon = ICONS[permission];
  const p = pill(state);
  const granted = state === "granted";
  const allow = () => {
    setAsking(true);
    window.openstream.app.requestPermission(permission).finally(() => setAsking(false));
  };
  return (
    <div className="perm-item" data-granted={granted} data-current={step.status === "current"}>
      <span className="perm-item__icon">
        <Icon />
      </span>
      <div className="perm-item__body">
        <div className="perm-item__title">{TITLES[permission]}</div>
        <p className="perm-item__why">{EXPLAIN[permission]}</p>
      </div>
      <div className="perm-item__action">
        <StatusPill tone={p.tone} label={p.label} />
        {!granted && (
          <>
            <button
              type="button"
              className={step.status === "current" ? "btn btn--primary" : "btn"}
              onClick={allow}
              disabled={asking}
            >
              {asking ? "Waiting for macOS…" : "Allow"}
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => window.openstream.app.openPrivacySettings(permission)}
            >
              Open System Settings
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export default function Permissions({ onDone }: { onDone: () => void }) {
  const [verdict, setVerdict] = useState<PermissionVerdict | null>(null);
  const [progress, setProgress] = useState<SetupProgress | null>(null);
  const [hotkey, setHotkey] = useState<StoredHotkey | null>(null);
  // Words landing in the try-out box is the first dictation: the paste fires an input event.
  const [dictated, setDictated] = useState(false);

  // A grant made in System Settings arrives as a push; nothing here asks the
  // user to re-check or relaunch.
  useEffect(() => {
    window.openstream.app.checkPermissions().then(setVerdict);
    return window.openstream.onPermissionsChanged(setVerdict);
  }, []);

  useEffect(() => {
    window.openstream.app.getSetupProgress().then((p) => p && setProgress(p));
    return window.openstream.onSetupProgress(setProgress);
  }, []);

  useEffect(() => {
    window.openstream.settings.get().then((s) => setHotkey(s.hotkey));
  }, []);

  const steps = onboardingSteps(verdict, progress);
  const ready = readyToTryOut(steps);
  const stepFor = (key: string) => steps.find((s) => s.key === key) as Step;

  return (
    <PageFrame
      title={ready ? "You’re all set" : "Let’s get you set up"}
      lede={
        ready
          ? "Try it below, then close this window. OpenStream keeps running in the menu bar for you."
          : "OpenStream needs your OK to place text at your cursor and hear the shortcut. macOS asks once for each, and this page notices as soon as you say yes."
      }
    >
      <div className="perm-list">
        {progress && <ModelsRow step={stepFor("models")} progress={progress} />}
        {verdict ? (
          (["accessibility", "inputMonitoring", "microphone", "systemAudio"] as const)
            .filter((key) => verdict.grants[key] !== "unsupported")
            .map((key) => <PermissionRow key={key} permission={key} state={verdict.grants[key]} step={stepFor(key)} />)
        ) : (
          <div className="perm-item">
            <div className="perm-item__body">
              <div className="perm-item__title">Checking…</div>
            </div>
          </div>
        )}
      </div>

      {ready && (
        <div className="perm-tryout">
          <label className="perm-item__title" htmlFor="tryout">
            Try it
          </label>
          <p className="perm-item__why">
            Click the box, hold {hotkey ? <KeyCaps hotkey={hotkey} /> : "your shortcut"} and say something. Let go and
            your words appear.
          </p>
          <textarea
            id="tryout"
            className="perm-tryout__field"
            rows={3}
            placeholder="Your words appear here"
            onInput={(e) => e.currentTarget.value.trim() && setDictated(true)}
          />
          {dictated && (
            <button type="button" className="btn" onClick={() => window.openstream.app.openItWorked()}>
              It worked: tell us on GitHub
            </button>
          )}
        </div>
      )}

      {ready && (
        <div className="perm-footer">
          <button type="button" className="btn btn--primary" onClick={onDone}>
            Done
          </button>
        </div>
      )}
    </PageFrame>
  );
}
