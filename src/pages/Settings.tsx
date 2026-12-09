import { useEffect, useState, type ReactNode } from "react";
import HotkeySettings from "../HotkeySettings";
import ModelSettings from "../ModelSettings";
import BreakSafeAppsSettings from "../BreakSafeAppsSettings";
import TermCorrectionsSettings from "../TermCorrectionsSettings";
import Toggle from "../components/Toggle";
import SettingRow from "../components/SettingRow";
import PageFrame from "../components/PageFrame";
import type { SettingsGroup } from "../nav";
import { CounterSetting } from "../FailureCounter";
import type { Diagnostics, OverlayPosition } from "../openstreamBridge";

function CopyTranscriptSection() {
  const [enabled, setEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    window.openstream.settings.get().then((settings) => setEnabled(settings.copyTranscriptToClipboard));
  }, []);

  return (
    <SettingRow title="Copy every dictation" desc="Also puts the finished text on the clipboard, replacing whatever you had copied.">
      <div className="setting-item__control">
        <Toggle
          label="Copy each finished dictation to the clipboard"
          checked={enabled ?? false}
          disabled={enabled === null}
          onChange={(next) => {
            setEnabled(next);
            window.openstream.settings
              .setCopyTranscript(next)
              .then((settings) => setEnabled(settings.copyTranscriptToClipboard));
          }}
        />
      </div>
    </SettingRow>
  );
}

const IDLE_UNLOAD_OPTIONS = [
  { value: 0, label: "Never (stay loaded)" },
  { value: 5, label: "After 5 minutes idle" },
  { value: 10, label: "After 10 minutes idle" },
  { value: 20, label: "After 20 minutes idle" },
  { value: 30, label: "After 30 minutes idle" },
  { value: 60, label: "After 1 hour idle" },
];

function IdleUnloadSection() {
  const [minutes, setMinutes] = useState<number | null>(null);

  useEffect(() => {
    window.openstream.settings.get().then((settings) => setMinutes(settings.idleUnloadMinutes));
  }, []);

  // A saved custom value that isn't one of the presets still needs a row.
  const options =
    minutes !== null && !IDLE_UNLOAD_OPTIONS.some((o) => o.value === minutes)
      ? [...IDLE_UNLOAD_OPTIONS, { value: minutes, label: `After ${minutes} minutes idle` }]
      : IDLE_UNLOAD_OPTIONS;

  return (
    <SettingRow title="Free memory when idle" desc="Unloads the speech models after a quiet spell; the next dictation waits a few seconds for them.">
      <div className="setting-item__control">
        <select
          className="field"
          value={minutes ?? 0}
          disabled={minutes === null}
          onChange={(event) => {
            const next = Number(event.target.value);
            setMinutes(next);
            window.openstream.settings
              .setIdleUnloadMinutes(next)
              .then((settings) => setMinutes(settings.idleUnloadMinutes));
          }}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
    </SettingRow>
  );
}

// #252: mirrors electron/languages.js - keep the two in step. Sorted by
// name; "auto" comes first.
const LANGUAGE_OPTIONS: { value: string; label: string }[] = [
  { value: "auto", label: "Detect automatically" },
  { value: "bs", label: "Bosnian" },
  { value: "bg", label: "Bulgarian" },
  { value: "hr", label: "Croatian" },
  { value: "cs", label: "Czech" },
  { value: "da", label: "Danish" },
  { value: "nl", label: "Dutch" },
  { value: "en", label: "English" },
  { value: "et", label: "Estonian" },
  { value: "fi", label: "Finnish" },
  { value: "fr", label: "French" },
  { value: "de", label: "German" },
  { value: "el", label: "Greek" },
  { value: "hu", label: "Hungarian" },
  { value: "it", label: "Italian" },
  { value: "lv", label: "Latvian" },
  { value: "lt", label: "Lithuanian" },
  { value: "mt", label: "Maltese" },
  { value: "pl", label: "Polish" },
  { value: "pt", label: "Portuguese" },
  { value: "ro", label: "Romanian" },
  { value: "ru", label: "Russian" },
  { value: "sr", label: "Serbian" },
  { value: "sk", label: "Slovak" },
  { value: "sl", label: "Slovenian" },
  { value: "es", label: "Spanish" },
  { value: "sv", label: "Swedish" },
  { value: "uk", label: "Ukrainian" },
  { value: "be", label: "Belarusian" },
];

function InputLanguageSection({
  language,
  setLanguage,
}: {
  language: string | null;
  setLanguage: (language: string) => void;
}) {
  return (
    <SettingRow title="Dictation language" desc="Pick a language for better accuracy; automatic cleanup runs only for English.">
      <div className="setting-item__control">
        <select
          className="field"
          value={language ?? "en"}
          disabled={language === null}
          onChange={(event) => {
            const next = event.target.value;
            setLanguage(next);
            window.openstream.settings
              .setInputLanguage(next)
              .then((settings) => setLanguage(settings.inputLanguage));
          }}
        >
          {LANGUAGE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
    </SettingRow>
  );
}

// The recommended model depends on the dictation language, so both sections
// share it.
function DictationEngineSections() {
  const [language, setLanguage] = useState<string | null>(null);

  useEffect(() => {
    window.openstream.settings.get().then((settings) => setLanguage(settings.inputLanguage));
  }, []);

  return (
    <>
      <InputLanguageSection language={language} setLanguage={setLanguage} />
      <SettingRow
        stacked
        title="Transcription model"
        desc="Which open-source model turns your voice into text, all running on this Mac. The recommendation fits your language, memory, macOS version and free disk. A model you have not used yet downloads the first time you dictate with it."
      >
        {language !== null && <ModelSettings language={language} />}
      </SettingRow>
    </>
  );
}

type MicrophoneOption = { deviceId: string; label: string };

function MicrophoneSection() {
  const [selected, setSelected] = useState<string | null>(null);
  const [devices, setDevices] = useState<MicrophoneOption[] | null>(null);

  useEffect(() => {
    window.openstream.settings.get().then((settings) => setSelected(settings.microphoneDeviceId));
  }, []);

  useEffect(() => {
    // #137: a device's label is blank until this window has an active or
    // previously-granted mic permission - request just enough to unlock
    // labels, then let the stream go immediately. The capture window keeps
    // its own separate, resident stream; this one only exists for a moment.
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        stream.getTracks().forEach((track) => track.stop());
        return navigator.mediaDevices.enumerateDevices();
      })
      .then((infos) =>
        setDevices(
          infos
            .filter((info) => info.kind === "audioinput")
            .map((info, index) => ({ deviceId: info.deviceId, label: info.label || `Microphone ${index + 1}` })),
        ),
      )
      .catch(() => setDevices([]));
  }, []);

  const knownSelection = selected && devices?.some((device) => device.deviceId === selected);

  return (
    <SettingRow
      title="Microphone"
      desc={
        devices !== null && devices.length === 0
          ? "No input devices found, or OpenStream doesn’t have microphone access yet."
          : "Which input to record from; System default follows whatever macOS is set to."
      }
    >
      <div className="setting-item__control">
        <select
          className="field"
          value={selected ?? ""}
          disabled={selected === null || devices === null}
          onChange={(event) => {
            const next = event.target.value || null;
            setSelected(next);
            window.openstream.settings
              .setMicrophoneDeviceId(next)
              .then((settings) => setSelected(settings.microphoneDeviceId));
          }}
        >
          <option value="">System default</option>
          {devices?.map((device) => (
            <option key={device.deviceId} value={device.deviceId}>
              {device.label}
            </option>
          ))}
          {/* The saved device is no longer in the list - unplugged, most
              likely. Keeps the picker honest rather than silently showing
              a blank selection; capture.js falls back to the system
              default on its own until a different device is picked here. */}
          {selected && devices !== null && !knownSelection && <option value={selected}>Not connected</option>}
        </select>
      </div>
    </SettingRow>
  );
}

function PauseMediaSection() {
  const [enabled, setEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    window.openstream.settings.get().then((settings) => setEnabled(settings.pauseMediaWhileRecording));
  }, []);

  return (
    <SettingRow title="Pause music while recording" desc="Pauses Music and Spotify while you record and resumes them after; macOS asks permission the first time.">
      <div className="setting-item__control">
        <Toggle
          label="Pause Music and Spotify while recording"
          checked={enabled ?? false}
          disabled={enabled === null}
          onChange={(next) => {
            setEnabled(next);
            window.openstream.settings
              .setPauseMediaWhileRecording(next)
              .then((settings) => setEnabled(settings.pauseMediaWhileRecording));
          }}
        />
      </div>
    </SettingRow>
  );
}

function SoundCuesSection() {
  const [enabled, setEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    window.openstream.settings.get().then((settings) => setEnabled(settings.soundCues));
  }, []);

  return (
    <SettingRow title="Sound cues" desc="A short sound when a recording starts and when the text lands.">
      <div className="setting-item__control">
        <Toggle
          label="Play a sound at the start and end of a dictation"
          checked={enabled ?? false}
          disabled={enabled === null}
          onChange={(next) => {
            setEnabled(next);
            window.openstream.settings.setSoundCues(next).then((settings) => setEnabled(settings.soundCues));
          }}
        />
      </div>
    </SettingRow>
  );
}

function DetectCallsSection() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  // Calls can only be recorded on macOS 14.4 and later; below that the
  // setting would do nothing, so it is not shown.
  const [supported, setSupported] = useState(false);

  useEffect(() => {
    window.openstream.settings.get().then((settings) => setEnabled(settings.detectCalls));
    window.openstream.app.checkPermissions().then((verdict) => setSupported(verdict.grants.systemAudio !== "unsupported"));
  }, []);

  if (!supported) return null;
  return (
    <SettingRow title="Detect calls" desc="When a call app or a call in your browser takes the microphone, asks whether to transcribe it. Nothing is recorded until you say yes.">
      <div className="setting-item__control">
        <Toggle
          label="Ask to transcribe calls"
          checked={enabled ?? false}
          disabled={enabled === null}
          onChange={(next) => {
            setEnabled(next);
            window.openstream.settings.setDetectCalls(next).then((settings) => setEnabled(settings.detectCalls));
          }}
        />
      </div>
    </SettingRow>
  );
}

const OVERLAY_POSITION_OPTIONS: { value: OverlayPosition; label: string }[] = [
  { value: "bottom", label: "Bottom centre" },
  { value: "bottom-left", label: "Bottom left" },
  { value: "bottom-right", label: "Bottom right" },
  { value: "top", label: "Top centre" },
  { value: "top-left", label: "Top left" },
  { value: "top-right", label: "Top right" },
];

function OverlayPositionSection() {
  const [position, setPosition] = useState<OverlayPosition | null>(null);

  useEffect(() => {
    window.openstream.settings.get().then((settings) => setPosition(settings.overlayPosition));
  }, []);

  return (
    <SettingRow title="Overlay position" desc="Where the push-to-talk overlay sits while you speak.">
      <div className="setting-item__control">
        <select
          className="field"
          value={position ?? "bottom"}
          disabled={position === null}
          onChange={(event) => {
            const next = event.target.value as OverlayPosition;
            setPosition(next);
            window.openstream.settings
              .setOverlayPosition(next)
              .then((settings) => setPosition(settings.overlayPosition));
          }}
        >
          {OVERLAY_POSITION_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
    </SettingRow>
  );
}

// #264: mirrors electron/recordingHistoryStore.js's DEFAULT_RETENTION_DAYS.
const HISTORY_RETENTION_OPTIONS = [
  { value: 0, label: "Forever" },
  { value: 7, label: "7 days" },
  { value: 30, label: "30 days" },
  { value: 90, label: "90 days" },
  { value: 365, label: "1 year" },
];

function HistoryRetentionDaysSection() {
  const [days, setDays] = useState<number | null>(null);

  useEffect(() => {
    window.openstream.settings.get().then((settings) => setDays(settings.historyRetentionDays));
  }, []);

  // A saved custom value that isn't one of the presets still needs a row.
  const options =
    days !== null && !HISTORY_RETENTION_OPTIONS.some((o) => o.value === days)
      ? [...HISTORY_RETENTION_OPTIONS, { value: days, label: `${days} days` }]
      : HISTORY_RETENTION_OPTIONS;

  return (
    <SettingRow title="Keep history for" desc="How long a dictation stays in History before it is deleted; only the text is kept, never the audio.">
      <div className="setting-item__control">
        <select
          className="field"
          value={days ?? 30}
          disabled={days === null}
          onChange={(event) => {
            const next = Number(event.target.value);
            setDays(next);
            window.openstream.settings
              .setHistoryRetentionDays(next)
              .then((settings) => setDays(settings.historyRetentionDays));
          }}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
    </SettingRow>
  );
}

// #264: mirrors electron/recordingHistoryStore.js's MAX_ENTRIES.
const HISTORY_MAX_ENTRIES_OPTIONS = [10, 25, 50, 100, 250];

function HistoryMaxEntriesSection() {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    window.openstream.settings.get().then((settings) => setCount(settings.historyMaxEntries));
  }, []);

  const options = count !== null && !HISTORY_MAX_ENTRIES_OPTIONS.includes(count)
    ? [...HISTORY_MAX_ENTRIES_OPTIONS, count].sort((a, b) => a - b)
    : HISTORY_MAX_ENTRIES_OPTIONS;

  return (
    <SettingRow title="History size" desc="The most dictations to keep at once; the oldest go first.">
      <div className="setting-item__control">
        <select
          className="field"
          value={count ?? 50}
          disabled={count === null}
          onChange={(event) => {
            const next = Number(event.target.value);
            setCount(next);
            window.openstream.settings
              .setHistoryMaxEntries(next)
              .then((settings) => setCount(settings.historyMaxEntries));
          }}
        >
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>
    </SettingRow>
  );
}

function PostProcessSection() {
  const [scriptPath, setScriptPath] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    window.openstream.settings.get().then((settings) => {
      setScriptPath(settings.postProcessScriptPath);
      setLoaded(true);
    });
  }, []);

  function pick() {
    window.openstream.settings.pickPostProcessScript().then((settings) => {
      if (!settings) return; // the picker was cancelled
      setScriptPath(settings.postProcessScriptPath);
    });
  }

  function clear() {
    window.openstream.settings
      .setPostProcessScript(null)
      .then((settings) => setScriptPath(settings.postProcessScriptPath));
  }

  return (
    <SettingRow
      stacked
      title="Post-processing hook"
      desc="Pipe the finished text through your own script (stdin in, stdout out) before it's delivered - a spellchecker, a personal glossary, a call out to a local model, anything you can script. It runs with full access to whatever the script itself can do, so only point this at something you trust. If it fails, times out, or goes missing, the text is delivered exactly as it would be without it."
    >
      <div className="setting-item__control">
        {scriptPath ? (
          <span className="chip">
            <span className="mono">{scriptPath}</span>
            <button type="button" onClick={clear} disabled={!loaded} aria-label="Remove the post-processing hook">
              ×
            </button>
          </span>
        ) : (
          <button type="button" className="btn" onClick={pick} disabled={!loaded}>
            Choose script…
          </button>
        )}
      </div>
    </SettingRow>
  );
}

// #138: local-only crash log, never sent - see crashLogStore.js.
function formatDiagnosticsText(diagnostics: Diagnostics): string {
  const lines = [
    `OpenStream ${diagnostics.appVersion}`,
    `${diagnostics.platform} ${diagnostics.arch}, ${diagnostics.osRelease}`,
    `Electron ${diagnostics.electronVersion}, Node ${diagnostics.nodeVersion}`,
    "",
  ];
  if (diagnostics.crashLog.length === 0) {
    lines.push("No crashes recorded.");
  } else {
    const count = diagnostics.crashLog.length;
    lines.push(`${count} crash${count === 1 ? "" : "es"} recorded (most recent first):`);
    for (const entry of diagnostics.crashLog) {
      lines.push("", `[${new Date(entry.at).toISOString()}] ${entry.type}: ${entry.message}`);
      if (entry.stack) lines.push(entry.stack);
    }
  }
  return lines.join("\n");
}

function DiagnosticsSection() {
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    window.openstream.app.getDiagnostics().then(setDiagnostics);
  }, []);

  function copy() {
    if (!diagnostics) return;
    window.openstream.app.copyDiagnostics(formatDiagnosticsText(diagnostics)).then((ok) => {
      if (!ok) return;
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  function clear() {
    window.openstream.app.clearCrashLog().then((crashLog) => {
      setDiagnostics((current) => (current ? { ...current, crashLog } : current));
    });
  }

  const crashCount = diagnostics?.crashLog.length ?? 0;

  return (
    <SettingRow
      title="Diagnostics"
      desc={`${
        diagnostics === null
          ? "Loading…"
          : crashCount === 0
            ? "No crashes recorded."
            : `${crashCount} crash${crashCount === 1 ? "" : "es"} recorded.`
      } Held on this Mac; nothing is sent anywhere.`}
    >
      <div className="setting-item__control">
        <button type="button" className="btn" onClick={copy} disabled={diagnostics === null}>
          {copied ? "Copied" : "Copy diagnostics"}
        </button>
        {crashCount > 0 && (
          <button type="button" className="btn btn--ghost" onClick={clear}>
            Clear crash log
          </button>
        )}
      </div>
    </SettingRow>
  );
}

function StartupSection() {
  const [openAtLogin, setOpenAtLogin] = useState<boolean | null>(null);

  useEffect(() => {
    window.openstream.app.getLoginItem().then(setOpenAtLogin);
  }, []);

  return (
    <SettingRow title="Launch at login" desc="Starts quietly in the menu bar, with no window.">
      <div className="setting-item__control">
        <Toggle
          label="Launch OpenStream at login"
          checked={openAtLogin ?? false}
          disabled={openAtLogin === null}
          onChange={(next) => {
            setOpenAtLogin(next);
            window.openstream.app.setLoginItem(next).then(setOpenAtLogin);
          }}
        />
      </div>
    </SettingRow>
  );
}

export default function Settings({ group }: { group: SettingsGroup | null }) {
  // A link from another screen (History's Change) opens this page at one
  // of its groups.
  useEffect(() => {
    if (!group) return;
    document.getElementById(`settings-${group}`)?.scrollIntoView({ block: "start" });
  }, [group]);

  return (
    <PageFrame title="Settings" lede="Choose how OpenStream listens, writes and remembers.">
      <SettingsGroupSection id="dictation" title="Dictation">
        <HotkeySettings />
        <DictationEngineSections />
        <MicrophoneSection />
      </SettingsGroupSection>

      <SettingsGroupSection id="text" title="Text">
        <SettingRow
          stacked
          title="Line breaks by app"
          desc="A paragraph break in a long dictation is inserted only in these apps, since a newline can send a half-typed message elsewhere."
        >
          <BreakSafeAppsSettings />
        </SettingRow>
        <SettingRow
          stacked
          title="Names & terms"
          desc="Fix a name or project term the transcription keeps getting wrong, whatever the capitalisation."
        >
          <TermCorrectionsSettings />
        </SettingRow>
        <CopyTranscriptSection />
      </SettingsGroupSection>

      <SettingsGroupSection id="sound" title="Sound and overlay">
        <PauseMediaSection />
        <SoundCuesSection />
        <OverlayPositionSection />
        <DetectCallsSection />
      </SettingsGroupSection>

      <SettingsGroupSection id="history" title="History and memory">
        <HistoryRetentionDaysSection />
        <HistoryMaxEntriesSection />
        <IdleUnloadSection />
      </SettingsGroupSection>

      <SettingsGroupSection id="app" title="App">
        <StartupSection />
        <PostProcessSection />
        <CounterSetting />
        <DiagnosticsSection />
      </SettingsGroupSection>
    </PageFrame>
  );
}

function SettingsGroupSection({ id, title, children }: { id: SettingsGroup; title: string; children: ReactNode }) {
  return (
    <section className="group" id={`settings-${id}`} aria-labelledby={`settings-${id}-title`}>
      <h2 id={`settings-${id}-title`}>{title}</h2>
      <div className="card">{children}</div>
    </section>
  );
}
