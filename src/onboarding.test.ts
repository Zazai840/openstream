import { describe, expect, it } from "vitest";
import type { PermissionVerdict, SetupProgress } from "./openstreamBridge";
import { onboardingSteps, readyToTryOut } from "./onboarding";

// Intent: one onboarding window, one step per grant, ticking by itself
// (the captain's words on OPEN-26).

function verdict(
  accessibility: string,
  inputMonitoring: string,
  microphone: string,
  systemAudio = "granted",
): PermissionVerdict {
  return {
    ok: accessibility === "granted" && inputMonitoring === "granted",
    grants: { accessibility, inputMonitoring, microphone, systemAudio },
    blocking: [],
    warnings: [],
    details: [],
  } as PermissionVerdict;
}

const downloading: SetupProgress = { phase: "download", role: "transcription", file: "m", bytes: 10, received: 1, total: 10 };

describe("onboardingSteps", () => {
  it("makes the first missing grant the current step and the rest wait", () => {
    const steps = onboardingSteps(verdict("missing", "missing", "pending"), null);
    expect(steps.map((s) => `${s.key}:${s.status}`)).toEqual([
      "models:done",
      "accessibility:current",
      "inputMonitoring:waiting",
      "microphone:waiting",
      "systemAudio:done",
    ]);
  });

  it("moves on to the next step as soon as Accessibility is granted", () => {
    const steps = onboardingSteps(verdict("granted", "missing", "pending"), null);
    expect(steps.find((s) => s.status === "current")?.key).toBe("inputMonitoring");
  });

  it("treats a denied microphone as the current step, not as done", () => {
    const steps = onboardingSteps(verdict("granted", "granted", "missing"), null);
    expect(steps.find((s) => s.status === "current")?.key).toBe("microphone");
    expect(readyToTryOut(steps)).toBe(false);
  });

  it("keeps the optional model download out of the way of the grants and of the try-out", () => {
    const steps = onboardingSteps(verdict("granted", "granted", "granted"), downloading);
    expect(steps[0]).toEqual({ key: "models", status: "waiting" });
    expect(readyToTryOut(steps)).toBe(true);
    expect(readyToTryOut(onboardingSteps(verdict("granted", "granted", "missing"), { phase: "ready" }))).toBe(false);
  });

  // Intent: the captain's words on OPEN-43 part 2 - System Audio Recording
  // is requested in onboarding, but only calls need it.
  it("lists System Audio Recording without letting it block the try-out or take the primary button", () => {
    const steps = onboardingSteps(verdict("granted", "granted", "granted", "pending"), { phase: "ready" });
    expect(steps.find((s) => s.key === "systemAudio")).toEqual({ key: "systemAudio", status: "waiting" });
    expect(steps.some((s) => s.status === "current")).toBe(false);
    expect(readyToTryOut(steps)).toBe(true);
  });

  it("leaves System Audio Recording out below macOS 14.4", () => {
    const steps = onboardingSteps(verdict("granted", "granted", "granted", "unsupported"), null);
    expect(steps.map((s) => s.key)).not.toContain("systemAudio");
  });

  it("waits on every grant until the first reading arrives", () => {
    expect(readyToTryOut(onboardingSteps(null, null))).toBe(false);
  });
});
