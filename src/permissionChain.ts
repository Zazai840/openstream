import type { PermissionKey, PermissionVerdict } from "./openstreamBridge";

// The grants one button asks for, in the order macOS needs them.
const CHAIN: PermissionKey[] = ["accessibility", "inputMonitoring", "microphone"];

export function nextToAsk(verdict: PermissionVerdict): PermissionKey | null {
  return CHAIN.find((key) => verdict.grants[key] !== "granted") ?? null;
}

export type ChainEnd = "done" | "refused" | "cancelled";

// Asks the next missing grant, then the next, until none is missing. The
// Accessibility and Input Monitoring requests only open System Settings, so
// the chain waits for the grant to be pushed, with no time limit; a refused
// microphone ends it, since macOS asks once.
export async function runPermissionChain({
  verdict,
  request,
  subscribe,
  signal,
  onAsking,
}: {
  verdict: PermissionVerdict;
  request: (key: PermissionKey) => Promise<PermissionVerdict>;
  subscribe: (callback: (verdict: PermissionVerdict) => void) => () => void;
  signal: AbortSignal;
  onAsking: (key: PermissionKey | null) => void;
}): Promise<ChainEnd> {
  let latest = verdict;
  let wake: (() => void) | null = null;
  const unsubscribe = subscribe((next) => {
    latest = next;
    wake?.();
  });
  signal.addEventListener("abort", () => wake?.());
  try {
    for (;;) {
      if (signal.aborted) return "cancelled";
      const key = nextToAsk(latest);
      if (!key) return "done";
      onAsking(key);
      latest = await request(key);
      while (latest.grants[key] !== "granted") {
        if (key === "microphone") return "refused";
        if (signal.aborted) return "cancelled";
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        wake = null;
      }
    }
  } finally {
    unsubscribe();
    onAsking(null);
  }
}
