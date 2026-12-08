const test = require("node:test");
const assert = require("node:assert/strict");
const { createFailureCounter, failureCodeFor } = require("./failureCounter");
const { createDictationIntake } = require("./dictationCoordinator");

// Typed here on purpose: this is what the privacy wording promises can be sent.
const PROMISED = [
  "held-switch", "held-field", "held-paste", "model-timeout", "model-busy", "model-error",
  "no-speech", "no-audio", "mic-error", "cancelled", "app-error",
];
const ADDRESS = /^https:\/\/openstream-zazai\.goatcounter\.com\/count\?p=\/failed\/([a-z-]+)&e=true&ns=true$/;

function recorder(isEnabled = () => true, reply = async () => ({ ok: true })) {
  const sent = [];
  const counter = createFailureCounter({
    isEnabled,
    fetch: (url, options) => {
      sent.push({ url, options });
      return reply();
    },
  });
  return { counter, sent, codes: () => sent.map(({ url }) => ADDRESS.exec(url)?.[1]) };
}

// The user's ask: count a press that ends without a successful transcription.
// The intake is the real one, so a reworded held reason shows up here.
function intake({ transcript = "ship it today", transcribeError, context = "com.apple.TextEdit", delivery } = {}) {
  return createDictationIntake({
    transcription: {
      async transcribe() {
        if (transcribeError) throw new Error(transcribeError);
        return transcript;
      },
    },
    contextDetection: {
      async getFocusContext() {
        if (context === null) throw new Error("accessibility-helper getContext request timed out after 3000ms");
        return { bundleId: context, isOneLineField: false, axReady: true };
      },
    },
    breakPlacement: { placeParagraphBreaks: async () => "NONE" },
    delivery: { deliver: delivery ?? (async () => ({ kind: "inserted" })) },
  });
}

const WAV = Buffer.alloc(45);
const held = (reason) => async () => ({ kind: "held", reason });

const OUTCOMES = [
  ["delivered", {}, null],
  ["app switched while speaking", { context: "com.apple.Terminal" }, "held-switch"],
  ["field unreadable", { context: null }, "held-field"],
  // The three InjectionEngine.swift hold reasons that are not a failed paste.
  ["app changed before typing", { delivery: held("the frontmost app changed during the dictation (was com.apple.TextEdit, now com.apple.Safari)") }, "held-switch"],
  ["app kept changing", { delivery: held("the front app kept changing, so we never trusted a target") }, "held-switch"],
  ["app never said what was focused", { delivery: held("the frontmost app never said what was focused, and hasn't been stable long enough to paste blind") }, "held-field"],
  ["paste failed", { delivery: async () => { throw new Error("accessibility-helper insertion failed: paste rejected"); } }, "held-paste"],
  // transcriptionHelper.js's own messages.
  ["model timed out", { transcribeError: "transcription-helper transcribe request timed out after 30000ms" }, "model-timeout"],
  ["model busy with a file", { transcribeError: "transcription-helper is busy transcribing a file - try dictating again in a moment" }, "model-busy"],
  ["model died", { transcribeError: "transcription-helper exited before replying" }, "model-error"],
  ["nothing heard", { transcript: "  " }, "no-speech"],
];

for (const [name, setup, code] of OUTCOMES) {
  test(`a press that ends "${name}" counts as ${code ?? "nothing"}`, async () => {
    const result = await intake(setup).complete(WAV, "com.apple.TextEdit");
    assert.equal(failureCodeFor(result), code);
  });
}

test("a recording with no audio counts as no-audio", async () => {
  assert.equal(failureCodeFor(await intake().complete(Buffer.alloc(44))), "no-audio");
});

// The user's ruling: off until the person says yes.
test("nothing is sent unless the setting is exactly true", () => {
  for (const value of [null, false, undefined, "true", 1]) {
    const { counter, sent } = recorder(() => value);
    counter.count("no-speech", {});
    counter.countResult({ status: "empty" }, {});
    assert.deepEqual(sent, [], String(value));
  }
});

test("a counter that cannot reach the site never throws into dictation", async () => {
  for (const reply of [async () => { throw new Error("net::ERR_INTERNET_DISCONNECTED"); }, async () => ({ ok: false, status: 400 }), () => { throw new Error("net is not ready"); }]) {
    const { counter, sent } = recorder(() => true, reply);
    counter.count("no-speech", {});
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(sent.length, 1);
  }
});

// The user's words: "nothing about the user". Property check, fixed seed: every
// request is the fixed address with a promised code, whatever the outcome holds.
test("only a fixed code ever leaves, whatever the outcome contains", () => {
  let seed = 20261207;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const pick = (list) => list[random(list.length)];
  const PIECES = [
    "meet me at 5 Oak Road", "com.apple.TextEdit", "/Users/sam/notes.txt", "sam@example.com", "&p=/x", "?e=false#", "%2F..", "\n", "ü🎤",
    "the frontmost app changed ", "couldn't read the focused field: ", "request timed out", "busy transcribing a file", ...PROMISED,
  ];
  const text = () => Array.from({ length: random(5) }, () => pick(PIECES)).join("");
  const options = new Set();
  const seen = new Set();
  for (let index = 0; index < 5000; index++) {
    const { counter, sent } = recorder();
    const status = pick(["delivered", "held", "failed", "no-speech", "empty", text()]);
    const press = {};
    if (status === "delivered") {
      counter.countResult({ status, text: text(), reason: text() }, press);
      assert.deepEqual(sent, [], `case ${index}: a delivered press was counted`);
    }
    counter.countResult({ status, stage: pick(["transcription", text()]), reason: pick([text(), undefined, { toString: text }]), text: text(), original: text() }, {});
    counter.count(pick([text(), ...PROMISED]), {});
    for (const request of sent) {
      const code = ADDRESS.exec(request.url)?.[1];
      assert.ok(PROMISED.includes(code), `case ${index}: ${request.url}`);
      seen.add(code);
      const { signal, ...rest } = request.options;
      options.add(JSON.stringify(rest));
    }
  }
  assert.deepEqual([...options], [JSON.stringify({ cache: "no-store", credentials: "omit", headers: { "User-Agent": "OpenStream/1 (counter)", "Accept-Language": "en" } })]);
  assert.equal(seen.size, PROMISED.length);
});

// The user wants how many times it occurs: one press, one count. Bounded check:
// every sequence of up to 4 reports on two presses.
test("a press is counted at most once, in every order of its failures", () => {
  const reports = [
    (counter, press) => counter.count("mic-error", press),
    (counter, press) => counter.count("cancelled", press),
    (counter, press) => counter.count("app-error", press),
    (counter, press) => counter.countResult({ status: "empty" }, press),
    (counter, press) => counter.countResult({ status: "delivered" }, press),
  ];
  const steps = reports.flatMap((report) => [0, 1].map((press) => ({ report, press })));
  let sequences = [[]];
  for (let length = 1; length <= 4; length++) {
    sequences = sequences.flatMap((sequence) => steps.map((step) => [...sequence, step]));
    for (const sequence of sequences) {
      const { counter, sent } = recorder();
      const presses = [{}, {}];
      for (const { report, press } of sequence) report(counter, presses[press]);
      const failed = new Set(sequence.filter(({ report }) => report !== reports[4]).map(({ press }) => press));
      assert.equal(sent.length, failed.size);
    }
  }
});
