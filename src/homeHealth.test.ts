// Source: the captain's words on OPEN-140 ("treat a refused microphone as a
// problem") and the staged Proof Home: the first failing check, in the order
// shortcut, microphone, speech model, typing, is the whole screen.
import { describe, expect, it } from "vitest";
import type { AppHealth } from "./openstreamBridge";
import { firstProblem, litNodes, nodeStates, relativeTime, wordCount } from "./homeHealth";

const WORKING: AppHealth = {
  permissions: { accessibility: "granted", inputMonitoring: "granted", microphone: "granted", systemAudio: "granted" },
  transcriptionModel: "ready",
  rewriteModel: "ready",
};

function health(change: Partial<AppHealth> & { grants?: Partial<AppHealth["permissions"]> }): AppHealth {
  return { ...WORKING, ...change, permissions: { ...WORKING.permissions, ...change.grants } };
}

describe("firstProblem", () => {
  it("is nothing when all four checks work", () => {
    expect(firstProblem(WORKING)).toBeNull();
  });

  it("treats a refused microphone as a problem that asks for the microphone itself", () => {
    const problem = firstProblem(health({ grants: { microphone: "missing" } }));
    expect(problem?.node).toBe("microphone");
    expect(problem?.fix).toEqual({ kind: "request", key: "microphone" });
  });

  it("does not call a microphone macOS has not asked about yet a problem", () => {
    expect(firstProblem(health({ grants: { microphone: "pending" } }))).toBeNull();
  });

  it("stops at the earliest failing check when several fail", () => {
    const all = health({ grants: { accessibility: "missing", microphone: "missing" }, transcriptionModel: "failed" });
    expect(firstProblem(all)?.node).toBe("microphone");
    expect(firstProblem(health({ grants: { accessibility: "missing" }, transcriptionModel: "failed" }))?.node).toBe("speech");
    expect(firstProblem(health({ grants: { accessibility: "missing" } }))?.node).toBe("typing");
  });

  it("restarts a stopped speech model, and reports a stopped text polish model outside the four checks", () => {
    expect(firstProblem(health({ transcriptionModel: "failed" }))?.fix).toEqual({ kind: "restart" });
    const polish = firstProblem(health({ rewriteModel: "failed" }));
    expect(polish).toMatchObject({ node: null, title: "The text polish model stopped" });
  });

  it("does not turn an unreadable Input Monitoring answer into a problem", () => {
    expect(firstProblem(health({ grants: { inputMonitoring: "unknown" } }))).toBeNull();
  });
});

describe("nodeStates", () => {
  it("marks a model that is starting or asleep without calling it broken", () => {
    expect(nodeStates(health({ transcriptionModel: "starting" })).speech).toBe("waiting");
    expect(nodeStates(health({ transcriptionModel: "asleep" })).speech).toBe("asleep");
  });
});

describe("relativeTime and wordCount", () => {
  const now = Date.UTC(2026, 11, 13, 15, 0);
  it("says how long ago the last dictation landed", () => {
    expect(relativeTime(now - 20_000, now)).toBe("just now");
    expect(relativeTime(now - 2 * 60_000, now)).toBe("2 minutes ago");
    expect(relativeTime(now - 61 * 60_000, now)).toBe("1 hour ago");
  });
  it("counts words, none for blank text", () => {
    expect(wordCount("Can you move the stand-up?")).toBe(5);
    expect(wordCount("   ")).toBe(0);
  });
});

describe("litNodes", () => {
  it("walks the checks in the order a dictation passes them", () => {
    expect(litNodes("recording", false)).toEqual(["shortcut", "microphone"]);
    expect(litNodes("transcribing", false)).toEqual(["speech"]);
    expect(litNodes("idle", true)).toEqual(["typing"]);
    expect(litNodes("idle", false)).toEqual([]);
  });
});
