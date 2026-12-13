import { useEffect, useRef, useState } from "react";
import type { GrantState, PermissionKey, PermissionVerdict, SetupProgress } from "../openstreamBridge";
import type { StoredHotkey } from "../hotkey/captureHotkey";
import KeyCaps from "../components/KeyCaps";
import { hotkeyParts } from "../hotkey/keycodeMap";
import PageFrame from "../components/PageFrame";
import { CheckIcon } from "../components/Icons";
import { onboardingSteps, readyToTryOut, type Step } from "../onboarding";
import { nextToAsk, runPermissionChain } from "../permissionChain";

// The three grants one button asks for, in the order macOS needs them, with
// what each lets OpenStream do (placed under its name as one short line).
const CHAIN_ROWS: { key: PermissionKey; title: string; why: string }[] = [
  { key: "accessibility", title: "Type for you", why: "Accessibility · Lets OpenStream place your words at the cursor." },
  { key: "inputMonitoring", title: "Hear the shortcut", why: "Input Monitoring · Lets your push-to-talk key work in every app." },
  { key: "microphone", title: "Hear you", why: "Microphone · Opens only while you hold the key." },
];

// The optional model download as one quiet row: a thin bar and a percentage,
// never a button unless it failed.
function ModelRow({ progress }: { progress: SetupProgress }) {
  const [retrying, setRetrying] = useState(false);
  const error = progress.phase === "error" ? progress.message : null;
  const downloading = "role" in progress ? progress : null;
  const pct =
    downloading && downloading.total
      ? Math.min(100, Math.round(((downloading.received ?? 0) / downloading.total) * 100))
      : null;
  const done = progress.phase === "ready";
  return (
    <div className="step">
      <span className="step__tick step__tick--wait" aria-hidden="true">
        ↓
      </span>
      <span className="step__body">
        <b>Text polish</b>
        <small>
          {error
            ? "The download failed. Dictation still works; check your connection and try again."
            : done
              ? "Optional · Ready"
              : "Optional · About 1.1 GB, arrives on its own"}
        </small>
        {error && <small className="error-text">{error}</small>}
      </span>
      {error ? (
        <button
          type="button"
          className="btn"
          disabled={retrying}
          onClick={() => {
            setRetrying(true);
            window.openstream.app.retryModelDownload().finally(() => setRetrying(false));
          }}
        >
          {retrying ? "Retrying…" : "Try again"}
        </button>
      ) : done ? null : (
        <>
          <span className="step__bar" aria-hidden="true">
            <i style={{ width: `${pct ?? 6}%` }} />
          </span>
          <span className="step__state">{pct !== null ? `${pct}%` : "…"}</span>
        </>
      )}
    </div>
  );
}

function StepRow({
  index,
  title,
  why,
  state,
  asking,
}: {
  index: number;
  title: string;
  why: string;
  state: GrantState;
  asking: boolean;
}) {
  const granted = state === "granted";
  return (
    <div className="step" data-granted={granted}>
      <span className={granted ? "step__tick step__tick--ok" : "step__tick step__tick--wait"} aria-hidden="true">
        {granted ? <CheckIcon /> : index}
      </span>
      <span className="step__body">
        <b>{title}</b>
        <small>{why}</small>
      </span>
      <span className={granted ? "step__state step__state--ok" : "step__state"}>
        {granted ? "On" : asking ? "Asking…" : "Waiting"}
      </span>
    </div>
  );
}

export default function Permissions({ onDone }: { onDone: () => void }) {
  const [verdict, setVerdict] = useState<PermissionVerdict | null>(null);
  const [progress, setProgress] = useState<SetupProgress | null>(null);
  const [hotkey, setHotkey] = useState<StoredHotkey | null>(null);
  const [holding, setHolding] = useState(false);
  // The key the one-button chain is asking for, or null when it is not running.
  const [asking, setAsking] = useState<PermissionKey | null>(null);
  const [refused, setRefused] = useState(false);
  const chain = useRef<AbortController | null>(null);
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

  useEffect(() => window.openstream.onDictationState((state) => setHolding(state === "recording")), []);

  useEffect(() => () => chain.current?.abort(), []);

  const steps = onboardingSteps(verdict, progress);
  const ready = readyToTryOut(steps);
  const missing = verdict ? CHAIN_ROWS.filter((row) => verdict.grants[row.key] !== "granted").length : CHAIN_ROWS.length;
  const stepFor = (key: string) => steps.find((s) => s.key === key) as Step;

  function allow() {
    if (!verdict || chain.current) return;
    const controller = new AbortController();
    chain.current = controller;
    setRefused(false);
    runPermissionChain({
      verdict,
      request: (key) => window.openstream.app.requestPermission(key),
      subscribe: window.openstream.onPermissionsChanged,
      signal: controller.signal,
      onAsking: setAsking,
    })
      .then((end) => setRefused(end === "refused"))
      .finally(() => {
        chain.current = null;
      });
  }

  const keyName = hotkey ? hotkeyParts(hotkey).join(" ") : "your shortcut";
  const systemAudio = verdict && verdict.grants.systemAudio !== "unsupported" ? verdict.grants.systemAudio : null;

  return (
    <PageFrame
      title={ready ? (dictated ? "It works" : "Now prove it works") : "Three yeses and you’re dictating"}
      lede={
        ready ? (
          `Hold ${keyName} and say anything. OpenStream keeps running in the menu bar for you.`
        ) : (
          "macOS asks for each in turn. This page notices every yes."
        )
      }
    >
      {ready ? (
        progress && stepFor("models").status !== "done" && (
          <div className="steps steps--quiet">
            <ModelRow progress={progress} />
          </div>
        )
      ) : (
      <div className="card steps">
        {CHAIN_ROWS.map((row, index) => (
          <StepRow
            key={row.key}
            index={index + 1}
            title={row.title}
            why={row.why}
            state={verdict ? verdict.grants[row.key] : "pending"}
            asking={asking === row.key}
          />
        ))}
        {progress && stepFor("models").status !== "done" && <ModelRow progress={progress} />}
        {systemAudio && systemAudio !== "granted" && (
          <div className="step">
            <span className="step__tick step__tick--wait" aria-hidden="true">
              +
            </span>
            <span className="step__body">
              <b>Record calls</b>
              <small>Optional · Only after you press Transcribe on a call prompt.</small>
            </span>
            <button type="button" className="btn" onClick={() => window.openstream.app.requestPermission("systemAudio")}>
              Allow
            </button>
          </div>
        )}
      </div>
      )}

      {!ready && (
        <>
          <div className="steps__cta">
            <button type="button" className="btn btn--primary" onClick={allow} disabled={!verdict || asking !== null}>
              {asking !== null
                ? asking === "microphone"
                  ? "Waiting for macOS…"
                  : "Waiting for System Settings…"
                : missing === CHAIN_ROWS.length
                  ? "Allow all three"
                  : refused
                    ? "Ask again"
                    : `Continue, ${missing} left`}
            </button>
            {verdict && nextToAsk(verdict) && asking === null && (
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => window.openstream.app.openPrivacySettings(nextToAsk(verdict) as PermissionKey)}
              >
                Open System Settings instead
              </button>
            )}
          </div>
          <p className="hint steps__hint">
            {asking !== null && asking !== "microphone"
              ? "Turn it on in System Settings. This page notices and moves on."
              : refused
                ? "macOS asks once. Turn the microphone on in System Settings, then ask again."
                : "One click. The prompts follow each other."}
          </p>
        </>
      )}

      {ready && (
        <section className="card perm-tryout" aria-label="Try it">
          <div className="perm-tryout__row">
            {hotkey ? <KeyCaps hotkey={hotkey} large pressed={holding} /> : null}
            <textarea
              id="tryout"
              className="perm-tryout__field"
              rows={3}
              autoFocus
              aria-label="Try it: hold your shortcut and say something"
              placeholder={holding ? "Listening. Let go when you’re done." : "Hold the key and say something. Your words appear here."}
              onInput={(e) => e.currentTarget.value.trim() && setDictated(true)}
            />
          </div>
          <div className="perm-footer">
            <button type="button" className="btn btn--primary" onClick={onDone}>
              Go to Home
            </button>
            {dictated && (
              <button type="button" className="btn" onClick={() => window.openstream.app.openItWorked()}>
                It worked: tell us on GitHub
              </button>
            )}
          </div>
        </section>
      )}
    </PageFrame>
  );
}
