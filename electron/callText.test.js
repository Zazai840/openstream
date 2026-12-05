const test = require("node:test");
const assert = require("node:assert/strict");
const { viewOf, markdownOf, applyNames, clock } = require("./callText");

const call = {
  id: "a", appName: "Zoom", startedAt: Date.UTC(2026, 11, 5, 10), endedAt: Date.UTC(2026, 11, 5, 10, 42),
  speakerNames: { "Speaker 2": "Priya" },
  turns: [
    { speaker: "You", start: 4, end: 8, text: "Shall we start?" },
    { speaker: "Speaker 2", start: 3725, end: 3730, text: "That works." },
  ],
  summary: {
    overview: "Speaker 2 agreed to the plan.",
    decisions: [{ text: "Launch on the 14th", at: 9 }],
    actionItems: [{ text: "Send the press list", owner: "Speaker 2", at: 31 }],
    openQuestions: [],
  },
};

test("clock shows mm:ss, and h:mm:ss from an hour", () => {
  assert.equal(clock(9), "00:09");
  assert.equal(clock(3725), "1:02:05");
});

// Source: OPEN-43 - renaming a speaker updates the transcript and the summary.
test("a renamed speaker shows in turns, the summary text and the owner", () => {
  const view = viewOf(call);
  assert.equal(view.turns[1].name, "Priya");
  assert.equal(view.summary.overview, "Priya agreed to the plan.");
  assert.equal(view.summary.actionItems[0].owner, "Priya");
  assert.equal(call.summary.overview, "Speaker 2 agreed to the plan.");
});

test("names are replaced once, so swapping two labels works", () => {
  assert.equal(applyNames("Speaker 1 and Speaker 2", { "Speaker 1": "Speaker 2", "Speaker 2": "Speaker 1" }), "Speaker 2 and Speaker 1");
});

test("markdown has the summary with times above the transcript", () => {
  const md = markdownOf(viewOf(call));
  assert.match(md, /^# Zoom call, .*\(42 min\)/);
  assert.match(md, /- Launch on the 14th \(00:09\)/);
  assert.match(md, /- \*\*Priya:\*\* Send the press list \(00:31\)/);
  assert.match(md, /- None/);
  assert.ok(md.indexOf("## Summary") < md.indexOf("## Transcript"));
  assert.match(md, /\*\*Priya\*\* \(1:02:05\): That works\./);
});
