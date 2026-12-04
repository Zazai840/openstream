import type { GrantState, PermissionKey, PermissionVerdict, SetupProgress } from "./openstreamBridge";

// The onboarding window is one list of steps. Each step is done, the current
// one (the first not done, which gets the primary button) or waiting.
export type StepKey = "models" | PermissionKey;
// Steps that are listed but never block the try-out or take the primary button:
// the model download and System Audio Recording (only needed to record calls).
const OPTIONAL: StepKey[] = ["models", "systemAudio"];
export type StepStatus = "done" | "current" | "waiting";
export type Step = { key: StepKey; status: StepStatus };

// A denied microphone stays the current step until it is granted: without
// it there is nothing to dictate.
function permissionDone(state: GrantState): boolean {
  return state === "granted";
}

function modelsDone(progress: SetupProgress | null): boolean {
  // No progress at all means the models were already in place at launch.
  return progress === null || progress.phase === "ready";
}

export function onboardingSteps(verdict: PermissionVerdict | null, progress: SetupProgress | null): Step[] {
  const done: Record<StepKey, boolean> = {
    models: modelsDone(progress),
    accessibility: verdict ? permissionDone(verdict.grants.accessibility) : false,
    inputMonitoring: verdict ? permissionDone(verdict.grants.inputMonitoring) : false,
    microphone: verdict ? permissionDone(verdict.grants.microphone) : false,
    systemAudio: verdict ? permissionDone(verdict.grants.systemAudio) : false,
  };
  const order: StepKey[] = ["models", "accessibility", "inputMonitoring", "microphone", "systemAudio"];
  let currentTaken = false;
  // Below macOS 14.4 calls cannot be recorded, so the step is not listed.
  const listed = order.filter((key) => !(key === "systemAudio" && verdict?.grants.systemAudio === "unsupported"));
  return listed.map((key) => {
    if (done[key]) return { key, status: "done" as const };
    if (!currentTaken && !OPTIONAL.includes(key)) {
      currentTaken = true;
      return { key, status: "current" as const };
    }
    return { key, status: "waiting" as const };
  });
}

// The try-out needs every dictation permission, not the optional steps: the
// one download left is the optional rewrite model, and dictation works
// without it or without recording calls.
export function readyToTryOut(steps: Step[]): boolean {
  return steps.filter((step) => !OPTIONAL.includes(step.key)).every((step) => step.status === "done");
}
