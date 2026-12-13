import type { AppHealth, PermissionKey } from "./openstreamBridge";

// Home's four checks, in the order a dictation travels: the key is heard,
// the microphone opens, the speech model writes, the words are typed.
export const PIPELINE = ["shortcut", "microphone", "speech", "typing"] as const;
export type PipelineNode = (typeof PIPELINE)[number];

export const NODE_LABEL: Record<PipelineNode, string> = {
  shortcut: "Shortcut",
  microphone: "Microphone",
  speech: "Speech model",
  typing: "Typing",
};

export type NodeState = "ok" | "bad" | "waiting" | "asleep";

export function nodeStates(health: AppHealth): Record<PipelineNode, NodeState> {
  const { permissions: grants } = health;
  const speech = health.transcriptionModel;
  return {
    // "unknown" is not a refusal: the probe could not tell, so it is not a problem screen.
    shortcut: grants.inputMonitoring === "missing" ? "bad" : "ok",
    // "pending" means macOS has not asked yet and will on the first press; only a refusal is a problem.
    microphone: grants.microphone === "missing" ? "bad" : "ok",
    speech: speech === "failed" ? "bad" : speech === "starting" ? "waiting" : speech === "asleep" ? "asleep" : "ok",
    typing: grants.accessibility === "granted" ? "ok" : "bad",
  };
}

export type Problem = {
  /** The failing check; null for the text polish model, which is not one of the four. */
  node: PipelineNode | null;
  title: string;
  text: string;
  action: string;
  fix: { kind: "request"; key: PermissionKey } | { kind: "restart" };
};

// The first check that fails, in pipeline order, is the whole screen.
export function firstProblem(health: AppHealth): Problem | null {
  const states = nodeStates(health);
  const broken = PIPELINE.find((node) => states[node] === "bad");
  switch (broken) {
    case "shortcut":
      return {
        node: broken,
        title: "It stops at the shortcut",
        text: "Input Monitoring is off, so OpenStream can’t hear the key you hold.",
        action: "Turn on Input Monitoring",
        fix: { kind: "request", key: "inputMonitoring" },
      };
    case "microphone":
      return {
        node: broken,
        title: "It stops at the microphone",
        text: "Microphone access is off, so every dictation comes back empty.",
        action: "Allow microphone",
        fix: { kind: "request", key: "microphone" },
      };
    case "speech":
      return {
        node: broken,
        title: "It stops at the speech model",
        text: "The speech model stopped. Restart it and you’re back to dictating.",
        action: "Restart",
        fix: { kind: "restart" },
      };
    case "typing":
      return {
        node: broken,
        title: "It stops at typing",
        text: "Accessibility is off, so your words can’t reach the cursor.",
        action: "Turn on Accessibility",
        fix: { kind: "request", key: "accessibility" },
      };
  }
  if (health.rewriteModel === "failed") {
    return {
      node: null,
      title: "The text polish model stopped",
      text: "Restart it to get your paragraph breaks back.",
      action: "Restart",
      fix: { kind: "restart" },
    };
  }
  return null;
}

export function relativeTime(then: number, now: number): string {
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
}

export function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

// The checks a live dictation is passing through: the key and the microphone
// while it is held, the speech model while it writes, typing as it lands.
export function litNodes(activity: "idle" | "recording" | "transcribing", landing: boolean): PipelineNode[] {
  if (activity === "recording") return ["shortcut", "microphone"];
  if (activity === "transcribing") return ["speech"];
  return landing ? ["typing"] : [];
}
