// Source: the staged Proof first run - one button asks the next missing grant
// each time the previous one is granted; System Settings grants arrive by
// push, so the chain waits for them instead of timing out.
import { describe, expect, it } from "vitest";
import type { GrantState, PermissionKey, PermissionVerdict } from "./openstreamBridge";
import { nextToAsk, runPermissionChain } from "./permissionChain";

function verdict(accessibility: GrantState, inputMonitoring: GrantState, microphone: GrantState): PermissionVerdict {
  return {
    ok: accessibility === "granted" && inputMonitoring === "granted",
    grants: { accessibility, inputMonitoring, microphone, systemAudio: "pending" },
    blocking: [],
    warnings: [],
    details: [],
  };
}

describe("nextToAsk", () => {
  it("is the first missing grant in the order Accessibility, Input Monitoring, Microphone", () => {
    expect(nextToAsk(verdict("missing", "missing", "pending"))).toBe("accessibility");
    expect(nextToAsk(verdict("granted", "missing", "pending"))).toBe("inputMonitoring");
    expect(nextToAsk(verdict("granted", "granted", "pending"))).toBe("microphone");
    expect(nextToAsk(verdict("granted", "granted", "granted"))).toBeNull();
  });
});

describe("runPermissionChain", () => {
  function harness(start: PermissionVerdict) {
    const listeners = new Set<(v: PermissionVerdict) => void>();
    const asked: PermissionKey[] = [];
    const controller = new AbortController();
    const push = (v: PermissionVerdict) => listeners.forEach((l) => l(v));
    return { listeners, asked, controller, push, start };
  }

  it("waits for a System Settings grant to be pushed, then asks the next one", async () => {
    const h = harness(verdict("missing", "missing", "pending"));
    const done = runPermissionChain({
      verdict: h.start,
      // Opening System Settings answers at once with the grant still missing.
      request: async (key) => {
        h.asked.push(key);
        return key === "microphone" ? verdict("granted", "granted", "granted") : h.start;
      },
      subscribe: (cb) => {
        h.listeners.add(cb);
        return () => h.listeners.delete(cb);
      },
      signal: h.controller.signal,
      onAsking: () => {},
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(h.asked).toEqual(["accessibility"]);
    h.push(verdict("granted", "missing", "pending"));
    await new Promise((r) => setTimeout(r, 0));
    expect(h.asked).toEqual(["accessibility", "inputMonitoring"]);
    h.push(verdict("granted", "granted", "pending"));
    expect(await done).toBe("done");
    expect(h.asked).toEqual(["accessibility", "inputMonitoring", "microphone"]);
    expect(h.listeners.size).toBe(0);
  });

  it("ends as refused when the microphone prompt is declined", async () => {
    const h = harness(verdict("granted", "granted", "pending"));
    const end = await runPermissionChain({
      verdict: h.start,
      request: async () => verdict("granted", "granted", "missing"),
      subscribe: () => () => {},
      signal: h.controller.signal,
      onAsking: () => {},
    });
    expect(end).toBe("refused");
  });

  it("stops waiting when cancelled", async () => {
    const h = harness(verdict("missing", "missing", "pending"));
    const done = runPermissionChain({
      verdict: h.start,
      request: async () => h.start,
      subscribe: () => () => {},
      signal: h.controller.signal,
      onAsking: () => {},
    });
    await Promise.resolve();
    h.controller.abort();
    expect(await done).toBe("cancelled");
  });
});
