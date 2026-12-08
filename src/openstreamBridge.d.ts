import type { StoredHotkey } from "./hotkey/captureHotkey";

export type TermCorrection = { heard: string; write: string };

export type OverlayPosition =
  | "bottom"
  | "bottom-left"
  | "bottom-right"
  | "top"
  | "top-left"
  | "top-right";

export type StoredSettings = {
  hotkey: StoredHotkey;
  breakSafeApps: string[];
  vocabularyProjectPath: string | null;
  termCorrections: TermCorrection[];
  copyTranscriptToClipboard: boolean;
  idleUnloadMinutes: number;
  pauseMediaWhileRecording: boolean;
  soundCues: boolean;
  detectCalls: boolean;
  /** null until the person has been asked. */
  countFailedPresses: boolean | null;
  overlayPosition: OverlayPosition;
  /** #252: "auto", "en", or another supported language code. */
  inputLanguage: string;
  /** OPEN-6: the id of the transcription model in use (electron/modelCatalog.js). */
  transcriptionModel: string;
  /** #137: a MediaDeviceInfo.deviceId, or null for the system default. */
  microphoneDeviceId: string | null;
  /** #264: 0 means never expire by time - still bounded by historyMaxEntries. */
  historyRetentionDays: number;
  historyMaxEntries: number;
  /** #259: a script the finished text is piped through before delivery, or null (off). */
  postProcessScriptPath: string | null;
};

/** The update prompt's state (electron/updater.js). */
export type UpdateState =
  | { phase: "idle" }
  | { phase: "available"; version: string; total: number; changes: string[] }
  | { phase: "updating"; version: string; step: number; steps: number; label: string }
  | { phase: "failed"; version: string; step: number; label?: string; reason: string | null; hasLog: boolean };

export type SetShortcutResult =
  | { ok: true; settings: StoredSettings }
  | { ok: false; kind: "unsupported" | "unavailable" | "internal-failure"; message: string };

/** OPEN-6: one speech model as described for this Mac and dictation language. */
export type ModelOption = {
  id: string;
  name: string;
  summary: string;
  detail: string;
  languageLabel: string;
  downloadMB: number;
  minMacOS: number;
  minMemoryGB: number;
  /** Word error rate (%) on clean and noisy recordings and ms per clip, or null when not measured. */
  measured: { cleanWer: number; noisyWer: number; msPerClip: number } | null;
  installed: boolean;
  supportsLanguage: boolean;
  /** False when macOS is too old for the model to load at all. */
  selectable: boolean;
  meetsBudget: boolean;
  problems: string[];
};

export type ModelCatalog = {
  recommendedId: string | null;
  selectedId: string;
  models: ModelOption[];
};

export type ModelHealth = "ready" | "starting" | "failed" | "asleep";

export type ModelRole = "transcription" | "rewrite";

// #47. accessibility: granted | missing. inputMonitoring: granted | missing
// | unknown (IOHIDCheckAccess couldn't tell). microphone: granted | missing
// | pending (macOS will prompt on first capture).
// systemAudio (System Audio Recording, for recording calls): granted | missing
// | pending | unsupported (below macOS 14.4, where the step is hidden).
export type GrantState = "granted" | "missing" | "unknown" | "pending" | "unsupported";

export type PermissionKey = "accessibility" | "inputMonitoring" | "microphone" | "systemAudio";

export type PermissionVerdict = {
  ok: boolean;
  grants: Record<PermissionKey, GrantState>;
  blocking: PermissionKey[];
  warnings: PermissionKey[];
  details: { key: PermissionKey; label: string; state: GrantState; settingsUrl: string }[];
};

export type AppHealth = {
  permissions: Record<PermissionKey, GrantState>;
  transcriptionModel: ModelHealth;
  rewriteModel: ModelHealth;
};

// #138: one main-process crash - an uncaught exception or an unhandled
// promise rejection. Local only, never sent anywhere.
export type CrashLogEntry = {
  type: "uncaughtException" | "unhandledRejection";
  message: string;
  stack: string | null;
  at: number;
};

export type Diagnostics = {
  appVersion: string;
  platform: string;
  arch: string;
  osRelease: string;
  electronVersion: string;
  nodeVersion: string;
  crashLog: CrashLogEntry[];
};

// #249: first-run model download.
export type SetupProgress =
  | { phase: "check" | "download" | "done"; role: string; file: string; bytes: number; received?: number; total?: number }
  | { phase: "ready" }
  | { phase: "error"; message: string };

// #136: one recorded dictation. delivered: false means it landed as a Held
// result instead (reason explains why); bundleId is the frontmost app at
// the time, or null if it couldn't be read.
export type RecordingHistoryEntry = {
  id: string;
  text: string;
  /** The rules-cleanup text from before the light edit; null when no edit was applied (and for entries recorded before it existed, which have no field at all). */
  original?: string | null;
  delivered: boolean;
  bundleId: string | null;
  reason: string | null;
  at: number;
};

// A recorded call with its transcript and summary, as the Calls page shows it:
// speaker names already applied (name), raw labels kept (speaker) for renaming.
// at is seconds into the call, null when the model gave no usable time.
export type CallItem = { text: string; at: number | null; owner?: string | null };
export type CallView = {
  id: string;
  appName: string;
  startedAt: number;
  endedAt: number;
  status: "transcribing" | "summarising" | "ready" | "failed";
  failedAt?: "transcribing" | "summarising";
  error?: string | null;
  /** Whole percent of the first-time summary model download, null when not downloading. */
  downloadPercent: number | null;
  speakers: { speaker: string; name: string }[];
  turns?: { speaker: string; name: string; start: number; end: number; text: string }[];
  summary?: {
    overview: string;
    decisions: CallItem[];
    actionItems: CallItem[];
    openQuestions: CallItem[];
  } | null;
};

export type VocabularyStatus = {
  path: string | null;
  termCount: number;
  filesRead: number;
  // Electron's IPC uses the structured clone algorithm, which preserves
  // Date instances - this arrives as a real Date, not a serialized string.
  scannedAt: Date | null;
};

// #253: one dropped/chosen file's place in the transcription queue.
export type FileTranscriptionStatus = "queued" | "transcribing" | "done" | "failed";

export type FileTranscriptionJob = {
  id: string;
  path: string;
  name: string;
  status: FileTranscriptionStatus;
  text: string | null;
  error: string | null;
  queuedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
};

export type FileTranscriptionActionResult = { ok: true; path?: string } | { ok: false; reason: string };

// Exposed by preload.js via contextBridge - see the comment there for what
// this is expected to grow into.
declare global {
  interface Window {
    openstream: {
      app: {
        getHealth(): Promise<AppHealth>;
        getLoginItem(): Promise<boolean>;
        setLoginItem(enabled: boolean): Promise<boolean>;
        checkPermissions(): Promise<PermissionVerdict>;
        /** Raises the macOS prompt for one grant, then returns a fresh verdict. */
        requestPermission(key: PermissionKey): Promise<PermissionVerdict>;
        openItWorked(): Promise<void>;
        openPrivacySettings(key: PermissionKey): Promise<void>;
        getSetupProgress(): Promise<SetupProgress | null>;
        retryModelDownload(): Promise<void>;
        restartModel(role: ModelRole): Promise<{ ok: boolean }>;
        getDiagnostics(): Promise<Diagnostics>;
        copyDiagnostics(text: string): Promise<boolean>;
        clearCrashLog(): Promise<CrashLogEntry[]>;
      };
      settings: {
        get(): Promise<StoredSettings>;
        setShortcut(shortcut: StoredHotkey): Promise<SetShortcutResult>;
        startShortcutCapture(): Promise<boolean>;
        stopShortcutCapture(): Promise<boolean>;
        onShortcutCaptured(callback: (shortcut: StoredHotkey) => void): () => void;
        setBreakSafeApps(apps: string[]): Promise<StoredSettings>;
        resetBreakSafeApps(): Promise<StoredSettings>;
        pickBreakSafeApp(): Promise<{ bundleId: string; name: string } | null>;
        setVocabularyProjectPath(
          projectPath: string | null
        ): Promise<{ settings: StoredSettings; status: VocabularyStatus }>;
        setTermCorrections(entries: TermCorrection[]): Promise<StoredSettings>;
        setCopyTranscript(enabled: boolean): Promise<StoredSettings>;
        setIdleUnloadMinutes(minutes: number): Promise<StoredSettings>;
        setPauseMediaWhileRecording(enabled: boolean): Promise<StoredSettings>;
        setSoundCues(enabled: boolean): Promise<StoredSettings>;
        setDetectCalls(enabled: boolean): Promise<StoredSettings>;
        setCountFailedPresses(enabled: boolean): Promise<StoredSettings>;
        setOverlayPosition(position: OverlayPosition): Promise<StoredSettings>;
        setInputLanguage(language: string): Promise<StoredSettings>;
        setTranscriptionModel(id: string): Promise<StoredSettings>;
        setMicrophoneDeviceId(deviceId: string | null): Promise<StoredSettings>;
        setHistoryRetentionDays(days: number): Promise<StoredSettings>;
        setHistoryMaxEntries(count: number): Promise<StoredSettings>;
        setPostProcessScript(scriptPath: string | null): Promise<StoredSettings>;
        pickPostProcessScript(): Promise<StoredSettings | null>;
      };
      update: {
        get(): Promise<UpdateState>;
        start(): Promise<void>;
        later(): Promise<void>;
        copyCommand(): Promise<void>;
        showLog(): Promise<void>;
        onChange(callback: (state: UpdateState) => void): () => void;
      };
      models: {
        catalog(): Promise<ModelCatalog>;
      };
      vocabulary: {
        rescan(): Promise<VocabularyStatus>;
        getStatus(): Promise<VocabularyStatus>;
        chooseFolder(): Promise<string | null>;
      };
      fileTranscription: {
        add(filePaths: string[]): Promise<string[]>;
        chooseFiles(): Promise<string[]>;
        getQueue(): Promise<FileTranscriptionJob[]>;
        retry(id: string): Promise<boolean>;
        remove(id: string): Promise<boolean>;
        clearFinished(): Promise<void>;
        copy(id: string): Promise<FileTranscriptionActionResult>;
        save(id: string): Promise<FileTranscriptionActionResult>;
      };
      files: {
        getPathForFile(file: File): string;
      };
      recordingHistory: {
        get(): Promise<RecordingHistoryEntry[]>;
        remove(id: string): Promise<RecordingHistoryEntry[]>;
        clear(): Promise<RecordingHistoryEntry[]>;
        copy(text: string): Promise<boolean>;
        /** App display names by bundle ID; null where the name is unknown. */
        getAppNames(bundleIds: string[]): Promise<Record<string, string | null>>;
      };
      calls: {
        get(): Promise<CallView[]>;
        renameSpeaker(id: string, speaker: string, name: string): Promise<CallView[]>;
        remove(id: string): Promise<CallView[]>;
        retry(id: string): Promise<boolean>;
        copy(id: string): Promise<boolean>;
        export(id: string): Promise<{ ok: boolean; path?: string }>;
      };
      onCalls(callback: (calls: CallView[]) => void): () => void;
      onNavigate(callback: (page: string) => void): () => void;
      onDictationState(callback: (state: "idle" | "recording" | "transcribing") => void): () => void;
      onPermissionsChanged(callback: (verdict: PermissionVerdict) => void): () => void;
      onSetupProgress(callback: (progress: SetupProgress) => void): () => void;
      onHealthChanged(callback: () => void): () => void;
      onFileTranscriptionQueue(callback: (jobs: FileTranscriptionJob[]) => void): () => void;
      onRecordingHistory(callback: (entries: RecordingHistoryEntry[]) => void): () => void;
    };
  }
}
