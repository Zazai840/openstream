import { useEffect, useRef, useState, type ReactNode } from "react";
import HotkeySettings from "../HotkeySettings";
import ModelSettings from "../ModelSettings";
import BreakSafeAppsSettings from "../BreakSafeAppsSettings";
import TermCorrectionsSettings from "../TermCorrectionsSettings";
import Toggle from "../components/Toggle";
import SettingRow from "../components/SettingRow";
import PageFrame from "../components/PageFrame";
import { SETTINGS_GROUPS, type SettingsGroup } from "../nav";
import { formatHotkey } from "../hotkey/keycodeMap";
import { listMicrophones, type MicrophoneOption } from "../microphones";
import { SettingsFilter } from "../settingsSearch";
import { CounterSetting } from "../FailureCounter";
import type { Diagnostics, OverlayPosition, StoredSettings } from "../openstreamBridge";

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

function MicrophoneSection() {
  const [selected, setSelected] = useState<string | null>(null);
  const [devices, setDevices] = useState<MicrophoneOption[] | null>(null);

  useEffect(() => {
    window.openstream.settings.get().then((settings) => setSelected(settings.microphoneDeviceId));
  }, []);

  useEffect(() => {
    listMicrophones(navigator.mediaDevices)
      .then(setDevices)
      .catch(() => setDevices([]));
  }, []);

  const knownSelection = selected && devices?.some((device) => device.deviceId === selected);

  return (
    <SettingRow
      title="Microphone"
      desc={
        devices !== null && devices.length === 0
          ? "No input devices found."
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

const GROUP_TITLES: Record<SettingsGroup, string> = {
  dictation: "Dictation",
  text: "Text",
  sound: "Sound and overlay",
  history: "History and memory",
  app: "App",
};

const label = (options: { value: string | number; label: string }[], value: string | number) =>
  options.find((option) => option.value === value)?.label ?? String(value);

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// What a collapsed group says about its values, in one line.
export function groupSummary(group: SettingsGroup, settings: StoredSettings): string {
  const onOff = (on: boolean, name: string) => `${name} ${on ? "on" : "off"}`;
  switch (group) {
    case "dictation":
      return [
        formatHotkey(settings.hotkey),
        label(LANGUAGE_OPTIONS, settings.inputLanguage),
        settings.microphoneDeviceId ? "Chosen microphone" : "System default microphone",
      ].join(" · ");
    case "text":
      return [
        count(settings.breakSafeApps.length, "app", "apps"),
        count(settings.termCorrections.length, "term", "terms"),
        onOff(settings.copyTranscriptToClipboard, "Copy"),
      ].join(" · ");
    case "sound":
      return [
        onOff(settings.pauseMediaWhileRecording, "Pause music"),
        onOff(settings.soundCues, "Sound cues"),
        label(OVERLAY_POSITION_OPTIONS, settings.overlayPosition),
      ].join(" · ");
    case "history":
      return [
        label(HISTORY_RETENTION_OPTIONS, settings.historyRetentionDays),
        count(settings.historyMaxEntries, "dictation", "dictations"),
        label(IDLE_UNLOAD_OPTIONS, settings.idleUnloadMinutes),
      ].join(" · ");
    case "app":
      return [
        settings.postProcessScriptPath ? "Hook on" : "No hook",
        settings.countFailedPresses ? "Counting failed presses" : "Not counting failed presses",
      ].join(" · ");
  }
}

export default function Settings({ group }: { group: SettingsGroup | null }) {
  // One group open at a time, like System Settings; a link from another
  // screen opens it at one of its groups.
  const [open, setOpen] = useState<SettingsGroup | null>(group ?? "dictation");
  const [query, setQuery] = useState("");
  const [settings, setSettings] = useState<StoredSettings | null>(null);
  const [none, setNone] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const searching = query.trim() !== "";

  useEffect(() => {
    if (group) setOpen(group);
  }, [group]);

  // The summaries read the saved values again whenever a group opens or closes.
  useEffect(() => {
    window.openstream.settings.get().then(setSettings);
  }, [open]);

  // Rows are hidden, not removed, so the empty line is read from the page.
  useEffect(() => {
    setNone(searching && !list.current?.querySelector("[data-setting-row]:not([hidden])"));
  }, [query, searching]);

  const rows: Record<SettingsGroup, ReactNode> = {
    dictation: (
      <>
        <HotkeySettings />
        <DictationEngineSections />
        <MicrophoneSection />
      </>
    ),
    text: (
      <>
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
      </>
    ),
    sound: (
      <>
        <PauseMediaSection />
        <SoundCuesSection />
        <OverlayPositionSection />
        <DetectCallsSection />
      </>
    ),
    history: (
      <>
        <HistoryRetentionDaysSection />
        <HistoryMaxEntriesSection />
        <IdleUnloadSection />
      </>
    ),
    app: (
      <>
        <StartupSection />
        <PostProcessSection />
        <CounterSetting />
        <DiagnosticsSection />
      </>
    ),
  };

  return (
    <PageFrame title="Settings" lede="Choose how OpenStream listens, writes and remembers.">
      <input
        className="field find"
        type="search"
        placeholder="Find a setting, like microphone or history"
        aria-label="Find a setting"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className="settings-list" ref={list}>
        {SETTINGS_GROUPS.map((id) => {
          const expanded = searching || open === id;
          return (
            <section className="card acc" id={`settings-${id}`} key={id}>
              <button
                type="button"
                className="acc__head"
                aria-expanded={expanded}
                onClick={() => !searching && setOpen(open === id ? null : id)}
              >
                <b>{GROUP_TITLES[id]}</b>
                {!expanded && settings && <span>{groupSummary(id, settings)}</span>}
              </button>
              {expanded && (
                <SettingsFilter.Provider value={{ query, group: GROUP_TITLES[id] }}>{rows[id]}</SettingsFilter.Provider>
              )}
            </section>
          );
        })}
      </div>
      {none && <p className="hint">No setting matches “{query.trim()}”.</p>}
    </PageFrame>
  );
}
