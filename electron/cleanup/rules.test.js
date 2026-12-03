const test = require("node:test");
const assert = require("node:assert/strict");
const { cleanup, parseNumberWords, applyCorrections } = require("./rules");
const samples = require("../../spike/llm-cleanup-latency/samples.json");

test("removes standalone and phrase fillers", () => {
  assert.equal(
    cleanup("um can you just uh run the test suite again"),
    "Can you just run the test suite again."
  );
  assert.equal(
    cleanup("I mean basically what I want is to ship it"),
    "What I want is to ship it."
  );
});

test("does not strip filler words that carry meaning", () => {
  assert.equal(cleanup("I like it a lot"), "I like it a lot.");
});

test("collapses stutters and repeats, including contractions", () => {
  assert.equal(cleanup("the the problem is is real"), "The problem is real.");
  assert.equal(cleanup("let's let's hold off"), "Let's hold off.");
  assert.equal(cleanup("we're we're optimizing early"), "We're optimizing early.");
});

test("normalises the transcription helper's hard line wraps", () => {
  assert.equal(cleanup("first part\nsecond part\nthird part"), "First part second part third part.");
});

test("applies technical vocabulary fixups", () => {
  const cases = [
    ["start the lama server", "Start the llama-server."],
    ["start the llama server", "Start the llama-server."],
    ["macos uses ram", "macOS uses RAM."],
    ["press the hot key", "Press the hotkey."],
    ["disable auto update", "Disable auto-update."],
    ["use rules based cleanup", "Use rules-based cleanup."],
    ["open git hub", "Open GitHub."],
    ["check the java script file", "Check the JavaScript file."],
    ["check the type script file", "Check the TypeScript file."],
  ];

  for (const [raw, expected] of cases) {
    assert.equal(cleanup(raw), expected, raw);
  }
});

test("#321: user term corrections rewrite a whole word or phrase, any casing", () => {
  const corrections = [
    { heard: "Nabeel", write: "Nabil" },
    { heard: "open stream", write: "OpenStream" },
  ];
  assert.equal(
    cleanup("i told nabeel about open stream", { corrections }),
    "I told Nabil about OpenStream.",
  );
  assert.equal(cleanup("NABEEL says hi", { corrections }), "Nabil says hi.");
});

test("#321: a correction never fires inside a longer word", () => {
  assert.equal(
    applyCorrections("Nabila met Nabeel", [{ heard: "Nabeel", write: "Nabil" }]),
    "Nabila met Nabil",
  );
});

test("#321: no corrections option leaves cleanup exactly as before", () => {
  assert.equal(cleanup("hello nabeel"), "Hello nabeel.");
  assert.equal(cleanup("hello nabeel", { corrections: [] }), "Hello nabeel.");
  assert.equal(cleanup("hello nabeel", { corrections: null }), "Hello nabeel.");
});

test("#321: a $ in the replacement stays literal", () => {
  assert.equal(
    applyCorrections("that costs five bucks", [{ heard: "five bucks", write: "$5" }]),
    "that costs $5",
  );
});

test("#321: corrections can override a built-in vocabulary rule", () => {
  assert.equal(cleanup("i run macos", { corrections: [{ heard: "macOS", write: "Mac OS" }] }), "I run Mac OS.");
});

test("#252: englishRules:false skips every English rule, tidies whitespace only", () => {
  // Fillers, "i", terminal punctuation - all left alone.
  assert.equal(
    cleanup("il  faut un point ici um", { englishRules: false }),
    "il faut un point ici um",
  );
  // The helper's hard line wraps still collapse (an STT artifact, not speech).
  assert.equal(cleanup("erste zeile\nzweite zeile", { englishRules: false }), "erste zeile zweite zeile");
  // englishRules omitted or true keeps today's behaviour.
  assert.equal(cleanup("run the tests um", { englishRules: true }), "Run the tests.");
});

test("capitalises sentence starts and bare i", () => {
  assert.equal(cleanup("i think i am ready"), "I think I am ready.");
});

test("adds a final full stop only when one isn't already there", () => {
  assert.equal(cleanup("is this ready?"), "Is this ready?");
  assert.equal(cleanup("needs a stop"), "Needs a stop.");
});

// The captain's decision (OPEN-8): no spoken commands, the text comes out as
// the words that were said, cleaned. Parakeet supplies the punctuation.
test("spoken commands are not interpreted: the words come out as said", () => {
  assert.equal(cleanup("first line new line second line"), "First line new line second line.");
  assert.equal(cleanup("add a new paragraph here"), "Add a new paragraph here.");
  assert.equal(cleanup("hello comma world period"), "Hello comma world period.");
  assert.equal(cleanup("buy milk scratch that buy oat milk"), "Buy milk scratch that buy oat milk.");
  assert.equal(cleanup("send a heart emoji please"), "Send a heart emoji please.");
  assert.equal(cleanup("bullet point milk bullet point eggs"), "Bullet point milk bullet point eggs.");
  assert.equal(cleanup("alpha dash beta open paren now close paren"), "Alpha dash beta open paren now close paren.");
  assert.equal(cleanup("quote hello end quote"), "Quote hello end quote.");
  assert.equal(cleanup("spell j o h n"), "Spell j o h n.");
  assert.doesNotMatch(cleanup("tab tab new line", { breakSafe: true }), /[\t\n]/);
});

test("squeezes doubled whitespace", () => {
  assert.equal(cleanup("too    many     spaces"), "Too many spaces.");
});

test("one-line box: no sentence breaks, no final stop, no newline", () => {
  const out = cleanup("search for the config file.", { oneLineBox: true });
  assert.equal(out, "Search for the config file");
  assert.ok(!out.includes("\n"));
  assert.ok(!out.endsWith("."));
});

test("parseNumberWords: standard English number-word grammar up to the thousands", () => {
  assert.equal(parseNumberWords("twenty"), 20);
  assert.equal(parseNumberWords("one hundred and fifty"), 150);
  assert.equal(parseNumberWords("two thousand five hundred"), 2500);
  assert.equal(parseNumberWords("nineteen"), 19);
  assert.equal(parseNumberWords("not a number"), null, "unrecognised words must not be guessed at");
});

test("converts spoken currency (#130): dollars, cents, and combined amounts", () => {
  const cases = [
    ["it costs twenty dollars", "It costs $20."],
    ["it costs one hundred and fifty dollars", "It costs $150."],
    ["it costs two thousand five hundred dollars", "It costs $2500."],
    ["it costs twenty dollars and fifty cents", "It costs $20.50."],
    ["that will be fifty cents", "That will be $0.50."],
  ];
  for (const [raw, expected] of cases) {
    assert.equal(cleanup(raw), expected, raw);
  }
});

test("currency conversion doesn't misfire on ordinary number words without a currency anchor", () => {
  assert.equal(cleanup("i have twenty of them"), "I have twenty of them.");
  assert.equal(cleanup("i need a bit more time"), "I need a bit more time.");
});

test("\"a\"/\"an\" as a number word means one, the same idiom as ordinary English", () => {
  assert.equal(cleanup("i only have a dollar to my name"), "I only have $1 to my name.");
  assert.equal(cleanup("that will cost a dollar and fifty cents"), "That will cost $1.50.");
});

test("compound spoken numbers in the tens become digits (#332)", () => {
  const cases = [
    ["i counted twenty three of them", "I counted 23 of them."],
    ["she is forty seven", "She is 47."],
    ["press the button ninety nine times", "Press the button 99 times."],
    ["chapter twenty-one", "Chapter 21."],
  ];
  for (const [raw, expected] of cases) {
    assert.equal(cleanup(raw), expected, raw);
  }
});

test("spoken-number conversion stays clear of anything ambiguous (#332)", () => {
  // A bare number word can still be prose ("twenty of them").
  assert.equal(cleanup("i have twenty of them"), "I have twenty of them.");
  // "X and Y" is an enumeration, not a sum.
  assert.equal(cleanup("read chapters one and two"), "Read chapters one and two.");
  // Hundred-scale numbers are left alone for now (often hyperbole).
  assert.equal(cleanup("i told you a hundred times"), "I told you a hundred times.");
  // Years read wrong if summed, so the teens form is untouched.
  assert.equal(cleanup("it was nineteen eighty four"), "It was nineteen eighty four.");
});

test("segments long run-ons on conjunctions", () => {
  const out = cleanup(samples.find((s) => s.id === "sent-3").messy);
  assert.ok(out.includes(". "), "expected at least one inserted sentence break");
});

test("stays within the 0.1-1.0ms budget (#24/#45) on the longest sample", () => {
  const longest = samples.reduce((a, b) => (b.messy.length > a.messy.length ? b : a));
  for (let i = 0; i < 50; i++) cleanup(longest.messy); // warm up

  const iterations = 200;
  const start = process.hrtime.bigint();
  for (let i = 0; i < iterations; i++) cleanup(longest.messy);
  const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6 / iterations;

  // Generous ceiling vs. the ~0.15ms measured locally, to absorb slower CI
  // hardware without being flaky - this guards against a real regression,
  // not against machine variance.
  assert.ok(elapsedMs < 5, `cleanup() averaged ${elapsedMs.toFixed(3)}ms, expected < 5ms`);
});

test("sweep over the spike sample set: coarse invariants hold", () => {
  for (const sample of samples) {
    const out = cleanup(sample.messy);
    assert.match(out, /^[A-Z]/, `${sample.id}: should start capitalised`);
    assert.match(out, /[.!?:]$/, `${sample.id}: should end with terminal punctuation`);
    assert.doesNotMatch(out, /\b(um|uh|erm)\b/i, `${sample.id}: filler word survived`);
    assert.doesNotMatch(out, /\b(\w+)\s+\1\b/i, `${sample.id}: doubled word survived`);
  }
});

// Intent: the light-edit plan's rule fixes - "collapse repeated phrases" ("or the or the").
test("collapses an immediately repeated two- to four-word phrase", () => {
  assert.equal(
    cleanup("we need to decide whether we go with the cheaper plan or the or the faster one"),
    "We need to decide whether we go with the cheaper plan or the faster one.",
  );
  assert.equal(cleanup("I think I think we should ship on monday"), "I think we should ship on monday.");
  assert.equal(
    cleanup("send the report to send the report to the team today"),
    "Send the report to the team today.",
  );
});

test("leaves a phrase echoed across punctuation and non-adjacent repeats alone", () => {
  assert.equal(cleanup("no way, no way"), "No way, no way.");
  // Five words is a sentence, not a stumble.
  assert.equal(
    cleanup("send the report to the team lead send the report to the team lead"),
    "Send the report to the team lead send the report to the team lead.",
  );
  assert.equal(
    cleanup("the plan is the plan we agreed and the plan holds"),
    "The plan is the plan we agreed and the plan holds.",
  );
});

// Intent: the light-edit plan's rule fixes - skip the run-on split when the light edit
// punctuates the text instead; the split landed mid-thought.
test("runOnSplit: false keeps a long run-on as one sentence; the default still splits it", () => {
  const runOn =
    "I want to open the settings and check the history page and then press clear and see whether it asks first because I think it just wipes everything and that is not great";
  assert.match(cleanup(runOn), /\. (And|But|So|Because)\b/);
  assert.doesNotMatch(cleanup(runOn, { runOnSplit: false }), /\. (And|But|So|Because)\b/);
});

// Intent: a model reply re-cased a term the user's correction already wrote;
// restoring it must not run the correction again ("next" -> "Next.js").
test("restoreWrittenForms puts a written form back without re-applying the heard form", () => {
  const { restoreWrittenForms, applyCorrections } = require("./rules");
  const entries = [{ heard: "claude", write: "Claude Code" }];
  const once = applyCorrections("ask claude about it", entries);
  assert.equal(once, "ask Claude Code about it");
  assert.equal(restoreWrittenForms("Ask claude code about it", entries), "Ask Claude Code about it");
  assert.equal(restoreWrittenForms(once, entries), once);
});
