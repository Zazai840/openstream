import type { GrantState, PermissionKey, PermissionVerdict, SetupProgress } from "./openstreamBridge";

// The onboarding window is one list of steps. Each step is done, the current
// one (the first not done, which gets the primary button) or waiting.
export type StepKey = "models" | PermissionKey;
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
  };
  const order: StepKey[] = ["models", "accessibility", "inputMonitoring", "microphone"];
  let currentTaken = false;
  return order.map((key) => {
    if (done[key]) return { key, status: "done" as const };
    if (!currentTaken && key !== "models") {
      currentTaken = true;
      return { key, status: "current" as const };
    }
    return { key, status: "waiting" as const };
  });
}

// The try-out needs every permission, not the models step: the one download
// left is the optional rewrite model, and dictation works without it.
export function readyToTryOut(steps: Step[]): boolean {
  return steps.filter((step) => step.key !== "models").every((step) => step.status === "done");
}
