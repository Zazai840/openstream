import { useEffect, useState } from "react";
import { captureHotkeyFromEvent, isCaptureCancelKey, type StoredHotkey } from "./hotkey/captureHotkey";
import SettingRow from "./components/SettingRow";
import KeyCaps from "./components/KeyCaps";

export const SHORTCUT_CAPTURE_PROMPT = "Press Option, Command, Control, Fn, Caps Lock, or F1–F19… (Esc to cancel)";
export const SHORTCUT_GUIDANCE =
  "F1–F12 require the top row to be in function-key mode. F13–F19 depend on keyboard support. Choose one standalone key: Option, Command, Control, Fn, or Caps Lock. OpenStream cannot reliably detect whether macOS or another app also uses a key. Fn and Caps Lock may not produce a usable event on every keyboard.";

// The shortcut and its change flow, shared by Settings and Home's Change key.
export function useShortcutChange() {
  const [shortcut, setShortcut] = useState<StoredHotkey | null>(null);
  const [recording, setRecording] = useState(false);
  const [shortcutChangePending, setShortcutChangePending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    window.openstream.settings
      .get()
      .then((settings) => setShortcut(settings.hotkey))
      .catch(() => setError("Unable to load the Push-to-talk shortcut."));
  }, []);

  useEffect(() => {
    if (!recording) return;

    let captureOpen = true;

    function stopNativeCapture() {
      void window.openstream.settings.stopShortcutCapture().catch(() => {});
    }

    function applyShortcut(nextShortcut: StoredHotkey) {
      if (!captureOpen) return;
      captureOpen = false;
      stopNativeCapture();
      setError(null);
      setRecording(false);
      setShortcutChangePending(true);
      window.openstream.settings
        .setShortcut(nextShortcut)
        .then((change) => {
          if (change.ok) {
            setShortcut(change.settings.hotkey);
            return;
          }
          setError(change.message);
        })
        .catch(() => setError("Unable to change the Push-to-talk shortcut."))
        .finally(() => setShortcutChangePending(false));
    }

    // #435: the only way out of capture mode besides successfully picking a
    // hotkey - Escape, Tab, or the whole app losing focus (see the blur
    // listener below). Leaves the shortcut untouched, unlike applyShortcut.
    function cancelCapture() {
      if (!captureOpen) return;
      captureOpen = false;
      stopNativeCapture();
      setError(null);
      setRecording(false);
    }

    function onKeyDown(event: KeyboardEvent) {
      if (isCaptureCancelKey(event)) {
        // Tab keeps its normal job - moving focus - Escape has no default
        // action worth preserving here.
        if (event.code !== "Tab") event.preventDefault();
        cancelCapture();
        return;
      }
      event.preventDefault();
      const result = captureHotkeyFromEvent(event);
      if (!result.ok) {
        setError(result.reason);
        return;
      }
      applyShortcut(result.hotkey);
    }

    // macOS exposes standalone Fn as a native modifier transition rather
    // than a reliable DOM keydown, so the main process captures it separately.
    const unsubscribe = window.openstream.settings.onShortcutCaptured(applyShortcut);
    window.addEventListener("keydown", onKeyDown, true);
    // #435: Cmd-Tabbing away (or any other way the window loses focus)
    // while capturing shouldn't leave capture mode armed for when it comes
    // back - the key that was about to be pressed was almost certainly
    // meant for whatever the user switched to.
    window.addEventListener("blur", cancelCapture);
    void window.openstream.settings.startShortcutCapture().catch(() => {});

    return () => {
      captureOpen = false;
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", cancelCapture);
      unsubscribe();
      stopNativeCapture();
    };
  }, [recording]);

  return {
    shortcut,
    recording,
    pending: shortcutChangePending,
    error,
    change() {
      setError(null);
      setRecording(true);
    },
  };
}

export default function HotkeySettings() {
  const { shortcut, recording, pending, error, change } = useShortcutChange();
  return <ShortcutRow shortcut={shortcut} recording={recording} pending={pending} error={error} onChange={change} />;
}

// The F-key guidance is only useful while picking a key, so it shows only
// then. Split out from the stateful component so both states can be drawn
// and tested without the capture machinery.
export function ShortcutRow({
  shortcut,
  recording,
  pending,
  error,
  onChange,
}: {
  shortcut: StoredHotkey | null;
  recording: boolean;
  pending: boolean;
  error: string | null;
  onChange: () => void;
}) {
  const buttonLabel = recording ? "Listening…" : pending ? "Checking shortcut…" : "Change shortcut";

  return (
    <SettingRow title="Push-to-talk shortcut" desc="Hold this key anywhere to dictate.">
      <div className="setting-item__control">
        {shortcut ? <KeyCaps hotkey={shortcut} /> : <span className="hint">Loading…</span>}
        <button type="button" className="btn btn--primary" onClick={onChange} disabled={recording || pending}>
          {buttonLabel}
        </button>
      </div>
      {recording && (
        <div className="setting-row__more" role="status">
          <p className="setting-row__prompt">{SHORTCUT_CAPTURE_PROMPT}</p>
          <p className="setting-item__desc">{SHORTCUT_GUIDANCE}</p>
        </div>
      )}
      {error && <p className="setting-row__more setting-error">{error}</p>}
    </SettingRow>
  );
}
