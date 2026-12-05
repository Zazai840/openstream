const test = require("node:test");
const assert = require("node:assert/strict");
const { summariseCall, chunkLines, parseSummary } = require("./callSummary");

// Source: OPEN-43 part C - summarise in chunks then combine, each item linked
// to a transcript time, and a time that is not in the call is not linked.
const turns = [
  { speaker: "You", start: 4, end: 8, text: "Shall we start with the launch date?" },
  { speaker: "Speaker 1", start: 9, end: 14, text: "Yes, marketing wants the 14th." },
  { speaker: "Speaker 2", start: 31, end: 35, text: "That works for us." },
];

const reply = (extra = {}) =>
  JSON.stringify({
    overview: "They agreed the launch date.",
    decisions: [{ text: "Launch moves to the 14th", at: "00:09" }],
    actionItems: [{ text: "Send the press list", owner: "Speaker 2", at: "00:31" }],
    openQuestions: [],
    ...extra,
  });

test("a single-chunk call is summarised in one model call, with times in seconds", async () => {
  const calls = [];
  const summary = await summariseCall({ turns, complete: async (m) => (calls.push(m), reply()) });
  assert.equal(calls.length, 1);
  assert.match(calls[0][1].content, /^\[00:04\] You: Shall we start/);
  assert.deepEqual(summary.decisions, [{ text: "Launch moves to the 14th", at: 9 }]);
  assert.deepEqual(summary.actionItems, [{ text: "Send the press list", owner: "Speaker 2", at: 31 }]);
});

test("a long call is summarised per chunk, then merged in a second pass", async () => {
  const long = Array.from({ length: 6 }, (_, i) => ({
    speaker: "Speaker 1", start: i * 600, end: i * 600 + 5, text: "word ".repeat(1000).trim(),
  }));
  const calls = [];
  await summariseCall({ turns: long, complete: async (m) => (calls.push(m), reply({ decisions: [{ text: "d", at: "10:00" }] })) });
  // 6000 words / 2500 per chunk = 3 chunks, then one merge.
  assert.equal(calls.length, 4);
  assert.match(calls[3][0].content, /merge/);
  assert.match(calls[3][1].content, /"at":"10:00"/);
});

test("chunks break between turns, never inside one", () => {
  const chunks = chunkLines(["a b c", "d e f", "g h i"], 5);
  assert.deepEqual(chunks, ["a b c", "d e f", "g h i"]);
});

test("a time outside the call or not a time is dropped, the item kept", () => {
  const summary = parseSummary(reply({ decisions: [{ text: "x", at: "99:00" }, { text: "y", at: "soon" }] }), 100);
  assert.deepEqual(summary.decisions, [{ text: "x", at: null }, { text: "y", at: null }]);
});

test("a reply with a thinking block or text around the JSON still parses", () => {
  const summary = parseSummary(`<think>hmm</think>Here you go: ${reply()}`, 100);
  assert.equal(summary.overview, "They agreed the launch date.");
});

test("a reply that is not a summary is an error", () => {
  assert.throws(() => parseSummary("sorry, I cannot", 100), /expected form/);
  assert.throws(() => parseSummary('{"overview":""}', 100), /no overview/);
});
