// Source: the staged Proof Settings - typing finds a setting by its name, its
// description or its group, and a collapsed group says what it holds.
import { describe, expect, it } from "vitest";
import type { StoredSettings } from "./openstreamBridge";
import { groupSummary } from "./pages/Settings";
import { matchesSetting } from "./settingsSearch";

describe("matchesSetting", () => {
  it("matches the name, the description or the group, in any case", () => {
    expect(matchesSetting("MICROPHONE", "Microphone", "Which input to record from", "Dictation")).toBe(true);
    expect(matchesSetting("record", "Microphone", "Which input to record from", "Dictation")).toBe(true);
    expect(matchesSetting("history", "Keep history for", "", "History and memory")).toBe(true);
    expect(matchesSetting("history", "Microphone", "Which input to record from", "Dictation")).toBe(false);
  });

  it("needs every word, and shows everything for an empty search", () => {
    expect(matchesSetting("sound cues", "Sound cues", "A short sound", "Sound and overlay")).toBe(true);
    expect(matchesSetting("sound zebra", "Sound cues", "A short sound", "Sound and overlay")).toBe(false);
    expect(matchesSetting("   ", "Anything")).toBe(true);
  });
});

const SETTINGS = {
  hotkey: { keyCode: 58, modifiers: [] },
  breakSafeApps: ["a", "b", "c", "d"],
  termCorrections: [{ heard: "x", write: "y" }],
  copyTranscriptToClipboard: false,
  pauseMediaWhileRecording: true,
  soundCues: false,
  overlayPosition: "bottom",
  inputLanguage: "en",
  microphoneDeviceId: null,
  historyRetentionDays: 30,
  historyMaxEntries: 100,
  idleUnloadMinutes: 0,
  postProcessScriptPath: null,
  countFailedPresses: null,
} as unknown as StoredSettings;

describe("groupSummary", () => {
  it("lists a group's values in one line", () => {
    expect(groupSummary("dictation", SETTINGS)).toBe("Option · English · System default microphone");
    expect(groupSummary("text", SETTINGS)).toBe("4 apps · 1 term · Copy off");
    expect(groupSummary("sound", SETTINGS)).toBe("Pause music on · Sound cues off · Bottom centre");
    expect(groupSummary("history", SETTINGS)).toBe("30 days · 100 dictations · Never (stay loaded)");
    expect(groupSummary("app", SETTINGS)).toBe("No hook · Not counting failed presses");
  });
});
