const test = require("node:test");
const assert = require("node:assert/strict");
const { createDictationIntake } = require("./dictationCoordinator");

const completedWav = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(40), Buffer.from([1, 2])]);

function wavWithMarker(marker) {
  return Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(40), Buffer.from(marker)]);
}

function createIntake({
  bundleId = "com.apple.TextEdit",
  isOneLineField = false,
  transcript = "hello world",
  breakReply = "none",
  transcribe,
  getFocusContext,
  placeParagraphBreaks,
  deliver,
  vocabulary,
  // #321: undefined = no corrections adapter wired (the default no-op).
  corrections,
  // #252: the transcription input language; undefined keeps the default "en".
  language,
  onDiagnostic,
  listDetection,
  // #259: undefined = no post-processing hook adapter wired (the default
  // no-op passthrough).
  postProcess,
  // ADR-0005: undefined = no light-edit adapter wired.
  lightEdit,
  lightEditMinWords,
} = {}) {
  const diagnostics = [];
  const delivered = [];
  const breakCalls = [];

  const intake = createDictationIntake({
    transcription: {
      transcribe: transcribe || (async () => transcript),
    },
    contextDetection: {
      getFocusContext: getFocusContext || (async () => ({ bundleId, isOneLineField })),
    },
    breakPlacement: {
      placeParagraphBreaks: placeParagraphBreaks || (async (sentences) => {
        breakCalls.push(sentences);
        return breakReply;
      }),
    },
    delivery: {
      deliver: deliver || (async (text) => {
        delivered.push(text);
        return { kind: "inserted" };
      }),
    },
    vocabulary,
    ...(corrections !== undefined ? { corrections } : {}),
    ...(language !== undefined ? { language: { get: () => language } } : {}),
    onDiagnostic: onDiagnostic || ((name, value) => diagnostics.push([name, value])),
    listDetection,
    ...(postProcess !== undefined ? { postProcess } : {}),
    ...(lightEdit !== undefined ? { lightEdit } : {}),
    ...(lightEditMinWords !== undefined ? { lightEditMinWords } : {}),
  });

  return { intake, diagnostics, delivered, breakCalls };
}

async function deliveredText(options) {
  const harness = createIntake(options);
  const result = await harness.intake.complete(completedWav);
  return { result, delivered: harness.delivered, breakCalls: harness.breakCalls };
}

test("completed recording is transcribed, cleaned, and delivered once", async () => {
  const transcriptionCalls = [];
  const contextCalls = [];
  const harness = createIntake({
    transcript: "um git hub java script",
    transcribe: async (wavBuffer) => {
      transcriptionCalls.push(wavBuffer);
      return "um git hub java script";
    },
    getFocusContext: async () => {
      contextCalls.push(true);
      return { bundleId: "com.apple.TextEdit", isOneLineField: false };
    },
  });

  const result = await harness.intake.complete(completedWav);

  assert.deepEqual(result, { status: "delivered", text: "GitHub JavaScript." });
  assert.deepEqual(transcriptionCalls, [completedWav]);
  assert.equal(contextCalls.length, 1);
  assert.deepEqual(harness.delivered, ["GitHub JavaScript."]);
});

test("#16: the vocabulary adapter's prompt is passed to transcribe", async () => {
  const transcriptionCalls = [];
  const harness = createIntake({
    transcribe: async (wavBuffer, prompt) => {
      transcriptionCalls.push(prompt);
      return "hello world";
    },
    vocabulary: { getPrompt: () => "useEffect, useState" },
  });

  await harness.intake.complete(completedWav);

  assert.deepEqual(transcriptionCalls, ["useEffect, useState"]);
});

test("#322: the written side of each term correction is passed to transcribe as a name to boost", async () => {
  const nameCalls = [];
  const harness = createIntake({
    transcribe: async (_wav, _prompt, _language, names) => {
      nameCalls.push(names);
      return "call Siobhan";
    },
    corrections: { getEntries: () => [{ heard: "shivon", write: "Siobhan" }, { heard: "pg", write: "PostgreSQL" }] },
  });

  await harness.intake.complete(completedWav);

  assert.deepEqual(nameCalls, [["Siobhan", "PostgreSQL"]]);
});

test("#16: with no vocabulary adapter configured, transcribe gets an empty prompt", async () => {
  const transcriptionCalls = [];
  const harness = createIntake({
    transcribe: async (wavBuffer, prompt) => {
      transcriptionCalls.push(prompt);
      return "hello world";
    },
  });

  await harness.intake.complete(completedWav);

  assert.deepEqual(transcriptionCalls, [""]);
});

test("#321: the corrections adapter's table is applied to the finished text", async () => {
  const { result, delivered } = await deliveredText({
    transcript: "i spoke to nabeel about open stream",
    corrections: {
      getEntries: () => [
        { heard: "Nabeel", write: "Nabil" },
        { heard: "open stream", write: "OpenStream" },
      ],
    },
  });
  assert.equal(result.status, "delivered");
  assert.deepEqual(delivered, ["I spoke to Nabil about OpenStream."]);
});

test("#321: corrections also reach a held (salvaged) transcript", async () => {
  const harness = createIntake({
    transcript: "tell nabeel it works",
    corrections: { getEntries: () => [{ heard: "Nabeel", write: "Nabil" }] },
    getFocusContext: async () => {
      throw new Error("helper is down");
    },
  });
  const result = await harness.intake.complete(completedWav);
  assert.equal(result.status, "held");
  assert.equal(result.text, "Tell Nabil it works.");
});

test("#321: with no corrections adapter, cleanup runs unchanged", async () => {
  const { result, delivered } = await deliveredText({ transcript: "hello nabeel" });
  assert.equal(result.status, "delivered");
  assert.deepEqual(delivered, ["Hello nabeel."]);
});

test("#252: the configured language is passed to the transcriber", async () => {
  const seen = [];
  const harness = createIntake({
    language: "fr",
    transcribe: async (_wav, _prompt, lang) => {
      seen.push(lang);
      return "bonjour tout le monde";
    },
  });
  await harness.intake.complete(completedWav);
  assert.deepEqual(seen, ["fr"]);
});

test("#252: a non-English dictation skips the English cleanup rules", async () => {
  // "period" is a spoken-punctuation command in English cleanup; in French
  // mode it must stay a literal word.
  const { result, delivered } = await deliveredText({
    language: "fr",
    transcript: "il faut un point period ici",
  });
  assert.equal(result.status, "delivered");
  assert.equal(delivered[0], "il faut un point period ici");
});

test("#252: auto and en both run the full English pass", async () => {
  for (const language of ["auto", "en"]) {
    const { delivered } = await deliveredText({ language, transcript: "um run the tests" });
    assert.equal(delivered[0], "Run the tests.", language);
  }
});

test("#252: a non-English dictation never calls the break-placement model", async () => {
  const harness = createIntake({
    language: "de",
    transcript: "erster satz. zweiter satz. dritter satz. vierter satz.",
  });
  await harness.intake.complete(completedWav);
  assert.equal(harness.breakCalls.length, 0);
});

test("#401: auto detects a non-Latin transcript and skips English cleanup", async () => {
  const { result, delivered } = await deliveredText({
    language: "auto",
    // "period" would be a spoken-punctuation command under English cleanup.
    transcript: "Привет, period, как дела",
  });
  assert.equal(result.status, "delivered");
  assert.equal(delivered[0], "Привет, period, как дела");
});

test("#401: auto still runs full cleanup on a Latin-script transcript", async () => {
  const { delivered } = await deliveredText({ language: "auto", transcript: "um run the tests" });
  assert.equal(delivered[0], "Run the tests.");
});

test("#401: auto on a non-Latin transcript also skips break placement", async () => {
  const harness = createIntake({
    language: "auto",
    transcript: "Первое предложение. Второе предложение. Третье предложение. Четвёртое.",
  });
  await harness.intake.complete(completedWav);
  assert.equal(harness.breakCalls.length, 0);
});

test("a one-line field drops the final full stop in a break-safe application", async () => {
  const { result, delivered } = await deliveredText({
    isOneLineField: true,
    transcript: "first line second line.",
  });

  assert.deepEqual(result, { status: "delivered", text: "First line second line" });
  assert.deepEqual(delivered, ["First line second line"]);
});

test("a not-AX-ready context (#181) delivers as one paragraph and records the fallback", async () => {
  let breakCalls = 0;
  const harness = createIntake({
    transcript: "first topic. still first topic. second topic. more on the second topic.",
    getFocusContext: async () => ({ bundleId: "com.apple.TextEdit", isOneLineField: true, axReady: false }),
    placeParagraphBreaks: async () => {
      breakCalls++;
      return "3";
    },
  });

  const result = await harness.intake.complete(completedWav);

  // isOneLineField:true is only a guess when axReady is false, so it no
  // longer drives automatic break placement - that stays off (breakCalls
  // 0) - and with no spoken break command in the transcript there are no
  // line breaks to emit anyway.
  assert.equal(breakCalls, 0);
  assert.equal(result.status, "delivered");
  assert.ok(!result.text.includes("\n"));
  assert.ok(harness.diagnostics.some(([name, value]) => name === "context.axReady" && value === false));
});

test("#307: an AX guess of a one-line field in a break-safe app does not strip the final full stop", async () => {
  const harness = createIntake({
    // The Notes repro: the body isn't AX-ready yet, so isOneLineField is a
    // guessed "true". Notes is break-safe, so the guess is not honoured.
    transcript: "hi my name is Nabil",
    getFocusContext: async () => ({ bundleId: "com.apple.Notes", isOneLineField: true, axReady: false }),
  });

  const result = await harness.intake.complete(completedWav);

  assert.deepEqual(result, { status: "delivered", text: "Hi my name is Nabil." });
  assert.ok(
    harness.diagnostics.some(
      ([name, value]) => name === "context.oneLineGuessOverridden" && value === "com.apple.Notes",
    ),
  );
});

test("#307: a real one-line field (axReady) still drops the final full stop", async () => {
  const harness = createIntake({
    // axReady true means isOneLineField is a real role read, not a guess.
    transcript: "hi my name is Nabil",
    getFocusContext: async () => ({ bundleId: "com.apple.Notes", isOneLineField: true, axReady: true }),
  });

  const result = await harness.intake.complete(completedWav);

  assert.deepEqual(result, { status: "delivered", text: "Hi my name is Nabil" });
  assert.ok(
    !harness.diagnostics.some(([name]) => name === "context.oneLineGuessOverridden"),
  );
});

test("eligible long dictation sends cleaned sentences once and applies returned break indices", async () => {
  const harness = createIntake({
    transcript: "first topic. still first topic. second topic. more on the second topic.",
    breakReply: "3",
  });

  const result = await harness.intake.complete(completedWav);

  assert.deepEqual(harness.breakCalls, [[
    "First topic.",
    "Still first topic.",
    "Second topic.",
    "More on the second topic.",
  ]]);
  assert.deepEqual(result, {
    status: "delivered",
    text: "First topic. Still first topic.\n\nSecond topic. More on the second topic.",
  });
  assert.deepEqual(harness.delivered, [
    "First topic. Still first topic.\n\nSecond topic. More on the second topic.",
  ]);
});

test("short, break-unsafe, and one-line dictations skip break placement", async () => {
  let calls = 0;
  const breakPlacement = async () => {
    calls++;
    return "2";
  };

  const short = createIntake({
    transcript: "first sentence. second sentence.",
    placeParagraphBreaks: breakPlacement,
  });
  const unsafe = createIntake({
    bundleId: "com.apple.Terminal",
    transcript: "first sentence. second sentence. third sentence. fourth sentence.",
    placeParagraphBreaks: breakPlacement,
  });
  const oneLine = createIntake({
    isOneLineField: true,
    transcript: "first sentence. second sentence. third sentence. fourth sentence.",
    placeParagraphBreaks: breakPlacement,
  });

  await short.intake.complete(completedWav);
  await unsafe.intake.complete(completedWav);
  await oneLine.intake.complete(completedWav);

  assert.equal(calls, 0);
});

test("repairs malformed break indices without retrying and records format and repair separately", async () => {
  let calls = 0;
  const harness = createIntake({
    transcript: "first sentence. second sentence. third sentence. fourth sentence.",
    placeParagraphBreaks: async () => {
      calls++;
      return "Break before -2, 3.5, 1, 3, 3, and 99.";
    },
  });

  const result = await harness.intake.complete(completedWav);

  assert.equal(calls, 1);
  assert.deepEqual(result, {
    status: "delivered",
    text: "First sentence. Second sentence.\n\nThird sentence. Fourth sentence.",
  });
  assert.deepEqual(harness.diagnostics, [
    ["language.input", "en"],
    ["vocabulary.promptLength", 0],
    ["language.englishCleanup", true],
    ["corrections.count", 0],
    ["context.bundleId", "com.apple.TextEdit"],
    ["context.axReady", true],
    ["context.breakSafe", true],
    ["context.oneLineField", false],
    ["paragraphBreaks.formatValid", false],
    ["paragraphBreaks.repairUsed", true],
    ["listBoundaries.formatValid", true],
    ["listBoundaries.repairUsed", false],
    ["postProcess.applied", false],
  ]);
});

test("a break reply with no usable indices falls back to one paragraph", async () => {
  const { result, delivered } = await deliveredText({
    transcript: "first sentence. second sentence. third sentence.",
    breakReply: "-2, 2.5, 1, 9, 9",
  });

  assert.deepEqual(result, {
    status: "delivered",
    text: "First sentence. Second sentence. Third sentence.",
  });
  assert.deepEqual(delivered, ["First sentence. Second sentence. Third sentence."]);
});

test("break-placement failure falls back to one paragraph without retrying", async () => {
  let calls = 0;
  const { result, delivered } = await deliveredText({
    transcript: "first sentence. second sentence. third sentence. fourth sentence.",
    placeParagraphBreaks: async () => {
      calls++;
      throw new Error("rewrite server unavailable");
    },
  });

  assert.equal(calls, 1);
  assert.deepEqual(result, {
    status: "delivered",
    text: "First sentence. Second sentence. Third sentence. Fourth sentence.",
  });
  assert.deepEqual(delivered, ["First sentence. Second sentence. Third sentence. Fourth sentence."]);
});

test("a three-sentence dictation never calls break placement, since no break could survive the 2-sentence paragraph limit", async () => {
  let calls = 0;
  const { delivered } = await deliveredText({
    transcript: "first sentence. second sentence. third sentence.",
    placeParagraphBreaks: async () => {
      calls++;
      return "2";
    },
  });

  assert.equal(calls, 0);
  assert.deepEqual(delivered, ["First sentence. Second sentence. Third sentence."]);
});

test("a flagged spoken list renders as bullets set off from the surrounding prose", async () => {
  const harness = createIntake({
    listDetection: true,
    transcript: "here is my shopping list. buy milk. buy eggs. buy bread.",
    breakReply: "BREAKS: none\nLIST: 2-4",
  });

  const result = await harness.intake.complete(completedWav);

  assert.deepEqual(result, {
    status: "delivered",
    text: "Here is my shopping list.\n\n- Buy milk.\n- Buy eggs.\n- Buy bread.",
  });
  assert.deepEqual(harness.diagnostics, [
    ["language.input", "en"],
    ["vocabulary.promptLength", 0],
    ["language.englishCleanup", true],
    ["corrections.count", 0],
    ["context.bundleId", "com.apple.TextEdit"],
    ["context.axReady", true],
    ["context.breakSafe", true],
    ["context.oneLineField", false],
    ["paragraphBreaks.formatValid", true],
    ["paragraphBreaks.repairUsed", false],
    ["listBoundaries.formatValid", true],
    ["listBoundaries.repairUsed", false],
    ["postProcess.applied", false],
  ]);
});

test("an out-of-range list range is clamped into the text and recorded as repaired", async () => {
  const harness = createIntake({
    listDetection: true,
    transcript: "first sentence. second sentence. third sentence. fourth sentence.",
    breakReply: "BREAKS: none\nLIST: 2-99",
  });

  const result = await harness.intake.complete(completedWav);

  assert.deepEqual(result, {
    status: "delivered",
    text: "First sentence.\n\n- Second sentence.\n- Third sentence.\n- Fourth sentence.",
  });
  assert.deepEqual(harness.diagnostics, [
    ["language.input", "en"],
    ["vocabulary.promptLength", 0],
    ["language.englishCleanup", true],
    ["corrections.count", 0],
    ["context.bundleId", "com.apple.TextEdit"],
    ["context.axReady", true],
    ["context.breakSafe", true],
    ["context.oneLineField", false],
    ["paragraphBreaks.formatValid", true],
    ["paragraphBreaks.repairUsed", false],
    ["listBoundaries.formatValid", true],
    ["listBoundaries.repairUsed", true],
    ["postProcess.applied", false],
  ]);
});

test("a malformed LIST line fails closed to prose without dropping paragraph breaks", async () => {
  const harness = createIntake({
    listDetection: true,
    transcript: "first sentence. second sentence. third sentence. fourth sentence.",
    breakReply: "BREAKS: 3\nLIST: the middle bit",
  });

  const result = await harness.intake.complete(completedWav);

  assert.deepEqual(result, {
    status: "delivered",
    text: "First sentence. Second sentence.\n\nThird sentence. Fourth sentence.",
  });
  assert.deepEqual(harness.diagnostics, [
    ["language.input", "en"],
    ["vocabulary.promptLength", 0],
    ["language.englishCleanup", true],
    ["corrections.count", 0],
    ["context.bundleId", "com.apple.TextEdit"],
    ["context.axReady", true],
    ["context.breakSafe", true],
    ["context.oneLineField", false],
    ["paragraphBreaks.formatValid", true],
    ["paragraphBreaks.repairUsed", false],
    ["listBoundaries.formatValid", false],
    ["listBoundaries.repairUsed", false],
    ["postProcess.applied", false],
  ]);
});

test("list detection is off by default: a valid range is parsed and reported but not rendered", async () => {
  const harness = createIntake({
    transcript: "here is my shopping list. buy milk. buy eggs. buy bread.",
    breakReply: "BREAKS: none\nLIST: 2-4",
  });

  const result = await harness.intake.complete(completedWav);

  assert.deepEqual(result, {
    status: "delivered",
    text: "Here is my shopping list. Buy milk. Buy eggs. Buy bread.",
  });
  assert.deepEqual(harness.diagnostics, [
    ["language.input", "en"],
    ["vocabulary.promptLength", 0],
    ["language.englishCleanup", true],
    ["corrections.count", 0],
    ["context.bundleId", "com.apple.TextEdit"],
    ["context.axReady", true],
    ["context.breakSafe", true],
    ["context.oneLineField", false],
    ["paragraphBreaks.formatValid", true],
    ["paragraphBreaks.repairUsed", false],
    ["listBoundaries.formatValid", true],
    ["listBoundaries.repairUsed", false],
    ["postProcess.applied", false],
  ]);
});

test("empty recordings do not call transcription or delivery", async () => {
  let transcribeCalls = 0;
  let deliveryCalls = 0;
  const harness = createIntake({
    transcribe: async () => {
      transcribeCalls++;
      return "unexpected";
    },
    deliver: async () => {
      deliveryCalls++;
      return { kind: "inserted" };
    },
  });

  const result = await harness.intake.complete(Buffer.alloc(44));

  assert.deepEqual(result, { status: "empty" });
  assert.equal(transcribeCalls, 0);
  assert.equal(deliveryCalls, 0);
});

test("no-speech transcription leaves the target application unchanged", async () => {
  let deliveryCalls = 0;
  const harness = createIntake({
    transcribe: async () => "   ",
    deliver: async () => {
      deliveryCalls++;
      return { kind: "inserted" };
    },
  });

  const result = await harness.intake.complete(completedWav);

  assert.deepEqual(result, { status: "no-speech" });
  assert.equal(deliveryCalls, 0);
});

test("transcription failure does not insert partial output", async () => {
  let deliveryCalls = 0;
  const harness = createIntake({
    transcribe: async () => {
      throw new Error("server unavailable");
    },
    deliver: async () => {
      deliveryCalls++;
      return { kind: "inserted" };
    },
  });

  const result = await harness.intake.complete(completedWav);

  assert.deepEqual(result, {
    status: "failed",
    stage: "transcription",
    reason: "server unavailable",
  });
  assert.equal(deliveryCalls, 0);
});

test("context detection failure holds the transcript instead of dropping it (#227)", async () => {
  let deliveryCalls = 0;
  const harness = createIntake({
    getFocusContext: async () => {
      throw new Error("accessibility unavailable");
    },
    deliver: async () => {
      deliveryCalls++;
      return { kind: "inserted" };
    },
  });

  const result = await harness.intake.complete(completedWav);

  // We have the words, we just don't know where they go - that's "held",
  // not a silent failure. Cleaned with the safe defaults (no line breaks).
  assert.equal(result.status, "held");
  assert.equal(result.text, "Hello world.");
  assert.match(result.reason, /couldn't read the focused field: accessibility unavailable/);
  assert.equal(deliveryCalls, 0, "a context failure never reaches delivery");
  assert.ok(
    harness.diagnostics.some(([name, value]) => name === "context.failure" && value === "accessibility unavailable"),
  );
});

test("#355: a different frontmost app than record start holds instead of delivering", async () => {
  let deliveryCalls = 0;
  const harness = createIntake({
    bundleId: "com.apple.Terminal",
    deliver: async () => {
      deliveryCalls++;
      return { kind: "inserted" };
    },
  });

  const result = await harness.intake.complete(completedWav, "com.apple.TextEdit");

  // The lazygit case: the words are innocent, the destination isn't - held,
  // not delivered into whatever is frontmost now.
  assert.equal(result.status, "held");
  assert.equal(result.text, "Hello world.");
  assert.match(
    result.reason,
    /the frontmost app changed while you were dictating \(was com\.apple\.TextEdit, now com\.apple\.Terminal\)/,
  );
  assert.equal(deliveryCalls, 0, "a mid-dictation app switch never reaches delivery");
  assert.ok(
    harness.diagnostics.some(
      ([name, value]) => name === "context.appSwitchedDuringDictation" && value === "com.apple.TextEdit -> com.apple.Terminal",
    ),
  );
});

test("#355: the same frontmost app at record start and at delivery proceeds normally", async () => {
  const harness = createIntake({ bundleId: "com.apple.TextEdit" });

  const result = await harness.intake.complete(completedWav, "com.apple.TextEdit");

  assert.equal(result.status, "delivered");
  assert.deepEqual(harness.delivered, ["Hello world."]);
});

test("#355: no record-start bundle id means the check is skipped entirely", async () => {
  const harness = createIntake({ bundleId: "com.apple.Terminal" });

  const result = await harness.intake.complete(completedWav);

  assert.equal(result.status, "delivered", "existing callers that don't track record start are unaffected");
});

test("#355: delivery gets the bundle id just confirmed as frontmost", async () => {
  const receivedArgs = [];
  const harness = createIntake({
    bundleId: "com.apple.Notes",
    deliver: async (...args) => {
      receivedArgs.push(args);
      return { kind: "inserted" };
    },
  });

  await harness.intake.complete(completedWav, "com.apple.Notes");

  assert.deepEqual(receivedArgs, [["Hello world.", "com.apple.Notes"]]);
});

// OPEN-8: spoken commands are gone, so a bare "paste" or "new paragraph" is
// just words the speaker said.
test("a spoken command word is delivered as text, not acted on", async () => {
  for (const transcript of ["paste", "first line new paragraph second line"]) {
    const { result } = await deliveredText({ transcript });
    assert.equal(result.status, "delivered", transcript);
    assert.ok(!result.text.includes("\n"), transcript);
  }
  const { delivered } = await deliveredText({ transcript: "paste" });
  assert.deepEqual(delivered, ["Paste."]);
});

test("delivery failure holds the complete finished text without retrying delivery", async () => {
  let deliveryCalls = 0;
  const harness = createIntake({
    deliver: async () => {
      deliveryCalls++;
      throw new Error("accessibility helper timed out");
    },
  });

  const result = await harness.intake.complete(completedWav);

  assert.deepEqual(result, {
    status: "held",
    text: "Hello world.",
    reason: "accessibility helper timed out",
  });
  assert.equal(deliveryCalls, 1);
});

test("held delivery preserves the complete finished text without retrying delivery", async () => {
  const delivered = [];
  const harness = createIntake({
    deliver: async (text) => {
      delivered.push(text);
      return { kind: "held", reason: "unverified target" };
    },
  });

  const result = await harness.intake.complete(completedWav);

  assert.deepEqual(result, {
    status: "held",
    text: "Hello world.",
    reason: "unverified target",
  });
  assert.deepEqual(delivered, ["Hello world."]);
});

test("#259: with no post-process hook configured, text is delivered unchanged", async () => {
  const harness = createIntake({ transcript: "hello world" });

  const result = await harness.intake.complete(completedWav);

  assert.deepEqual(result, { status: "delivered", text: "Hello world." });
  assert.deepEqual(harness.delivered, ["Hello world."]);
});

test("#259: a post-process hook's output is what gets delivered", async () => {
  const harness = createIntake({
    transcript: "hello world",
    postProcess: { run: async (text) => text.toUpperCase() },
  });

  const result = await harness.intake.complete(completedWav);

  assert.deepEqual(result, { status: "delivered", text: "HELLO WORLD." });
  assert.deepEqual(harness.delivered, ["HELLO WORLD."]);
  assert.ok(harness.diagnostics.some(([name, value]) => name === "postProcess.applied" && value === true));
});

test("#259: a hook's line breaks are dropped where breaks are unsafe, kept where they are safe (OPEN-111 B)", async () => {
  const hook = { run: async () => "one\n\ntwo\nthree" };
  const terminal = await deliveredText({ transcript: "hello world", bundleId: "com.apple.Terminal", postProcess: hook });
  assert.deepEqual(terminal.delivered, ["one two three"]);

  const oneLine = await deliveredText({ transcript: "hello world", bundleId: "com.apple.TextEdit", isOneLineField: true, postProcess: hook });
  assert.deepEqual(oneLine.delivered, ["one two three"]);

  const textEdit = await deliveredText({ transcript: "hello world", bundleId: "com.apple.TextEdit", postProcess: hook });
  assert.deepEqual(textEdit.delivered, ["one\n\ntwo\nthree"]);
});

test("#259: a hook that throws falls back to the un-hooked text, delivery still proceeds", async () => {
  const harness = createIntake({
    transcript: "hello world",
    postProcess: {
      run: async () => {
        throw new Error("script exited with code 1");
      },
    },
  });

  const result = await harness.intake.complete(completedWav);

  assert.deepEqual(result, { status: "delivered", text: "Hello world." });
  assert.deepEqual(harness.delivered, ["Hello world."]);
  assert.ok(
    harness.diagnostics.some(([name, value]) => name === "postProcess.failure" && value === "script exited with code 1"),
  );
});

test("#259: a hook returning a non-string is treated as a failure, falls back", async () => {
  const harness = createIntake({
    transcript: "hello world",
    postProcess: { run: async () => 42 },
  });

  const result = await harness.intake.complete(completedWav);

  assert.deepEqual(result, { status: "delivered", text: "Hello world." });
  assert.ok(harness.diagnostics.some(([name]) => name === "postProcess.failure"));
});

test("#259: a hook that deliberately empties the text results in no-speech, not an empty delivery", async () => {
  const harness = createIntake({
    transcript: "hello world",
    postProcess: { run: async () => "" },
  });

  const result = await harness.intake.complete(completedWav);

  assert.deepEqual(result, { status: "no-speech" });
  assert.deepEqual(harness.delivered, []);
});

test("#259: a held delivery carries the hook's output, not the pre-hook text", async () => {
  const delivered = [];
  const harness = createIntake({
    transcript: "hello world",
    postProcess: { run: async (text) => text.toUpperCase() },
    deliver: async (text) => {
      delivered.push(text);
      return { kind: "held", reason: "unverified target" };
    },
  });

  const result = await harness.intake.complete(completedWav);

  assert.deepEqual(result, { status: "held", text: "HELLO WORLD.", reason: "unverified target" });
  assert.deepEqual(delivered, ["HELLO WORLD."]);
});

test("completed recordings are processed and delivered in FIFO order", async () => {
  const firstTranscription = {};
  const firstTranscriptionReady = new Promise((resolve) => {
    firstTranscription.release = resolve;
  });
  const order = [];
  const harness = createIntake({
    transcribe: async (wavBuffer) => {
      const label = String.fromCharCode(wavBuffer[44]);
      order.push(`transcribe:${label}`);
      if (label === "a") await firstTranscriptionReady;
      return label === "a" ? "first result" : "second result";
    },
    deliver: async (text) => {
      order.push(`deliver:${text}`);
      return { kind: "inserted" };
    },
  });
  const firstWav = wavWithMarker("a");
  const secondWav = wavWithMarker("b");

  const first = harness.intake.complete(firstWav);
  const second = harness.intake.complete(secondWav);
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(order, ["transcribe:a"]);
  firstTranscription.release();
  const results = await Promise.all([first, second]);

  assert.deepEqual(results, [
    { status: "delivered", text: "First result." },
    { status: "delivered", text: "Second result." },
  ]);
  assert.deepEqual(order, [
    "transcribe:a",
    "deliver:First result.",
    "transcribe:b",
    "deliver:Second result.",
  ]);
});

test("a failed recording does not stop later queued recordings", async () => {
  const transcribeCalls = [];
  const harness = createIntake({
    transcribe: async (wavBuffer) => {
      const label = String.fromCharCode(wavBuffer[44]);
      transcribeCalls.push(label);
      if (label === "a") throw new Error("first server failure");
      return "second result";
    },
  });
  const firstWav = wavWithMarker("a");
  const secondWav = wavWithMarker("b");

  const results = await Promise.all([
    harness.intake.complete(firstWav),
    harness.intake.complete(secondWav),
  ]);

  assert.deepEqual(transcribeCalls, ["a", "b"]);
  assert.deepEqual(results, [
    { status: "failed", stage: "transcription", reason: "first server failure" },
    { status: "delivered", text: "Second result." },
  ]);
});

// Intent: the approved plan for the light edit and the project owner's choice of "12 words
// or more": the model edits long dictations, a word check guards its reply,
// and any other outcome pastes the rules text.
const TWELVE_WORDS = "so we should probably ship on monday because the tests are still flaky";
const ELEVEN_WORDS = "we should probably ship on monday because the tests are flaky";

function lightEditHarness(reply, extra = {}) {
  const calls = [];
  const lightEdit = {
    edit: async (text) => {
      calls.push(text);
      if (reply instanceof Error) throw reply;
      return typeof reply === "function" ? reply(text) : reply;
    },
  };
  return { calls, lightEdit, ...extra };
}

test("light edit: a word-checked reply is delivered, re-finished, and the rules text kept as original", async () => {
  const { calls, lightEdit } = lightEditHarness("We should probably ship on Monday, because the tests are still flaky.");
  const harness = createIntake({ transcript: "okay " + TWELVE_WORDS, lightEdit });
  const result = await harness.intake.complete(completedWav);
  assert.equal(result.status, "delivered");
  assert.equal(result.text, "We should probably ship on Monday, because the tests are still flaky.");
  assert.equal(harness.delivered[0], result.text);
  assert.equal(result.original, "We should probably ship on monday because the tests are still flaky.");
  assert.deepEqual(harness.diagnostics.find(([name]) => name === "lightEdit.applied"), ["lightEdit.applied", { removed: 0 }]);
  assert.equal(calls.length, 1);
});

test("light edit: the model receives the text before the run-on split", async () => {
  const runOn =
    "I want to open the settings and check the history page and then press clear and see whether it asks first because I think it just wipes everything and that is not great";
  const { calls, lightEdit } = lightEditHarness((text) => text);
  await createIntake({ transcript: runOn, lightEdit }).intake.complete(completedWav);
  assert.doesNotMatch(calls[0], /\. (And|But|So|Because)\b/);
});

test("light edit: a reply with a word the speaker never said is rejected and the rules text is delivered", async () => {
  const { lightEdit } = lightEditHarness("We should probably ship on Monday since the tests are still flaky.");
  const harness = createIntake({ transcript: TWELVE_WORDS, lightEdit });
  const result = await harness.intake.complete(completedWav);
  assert.equal(result.text, "We should probably ship on monday because the tests are still flaky.");
  assert.equal(result.original, undefined);
  assert.deepEqual(harness.diagnostics.find(([name]) => name === "lightEdit.rejected"), ["lightEdit.rejected", "words-changed"]);
});

test("light edit: a reply that drops more than one word in six is rejected", async () => {
  const { lightEdit } = lightEditHarness("Ship on monday.");
  const harness = createIntake({ transcript: TWELVE_WORDS, lightEdit });
  const result = await harness.intake.complete(completedWav);
  assert.equal(result.text, "We should probably ship on monday because the tests are still flaky.");
  assert.deepEqual(harness.diagnostics.find(([name]) => name === "lightEdit.rejected"), ["lightEdit.rejected", "too-many-removed"]);
});

test("light edit: a failing or timed-out model never blocks delivery", async () => {
  const { lightEdit } = lightEditHarness(new Error("The operation was aborted due to timeout"));
  const harness = createIntake({ transcript: TWELVE_WORDS, lightEdit });
  const result = await harness.intake.complete(completedWav);
  assert.equal(result.status, "delivered");
  assert.equal(result.text, "We should probably ship on monday because the tests are still flaky.");
  assert.deepEqual(harness.diagnostics.find(([name]) => name === "lightEdit.failure"), [
    "lightEdit.failure",
    "The operation was aborted due to timeout",
  ]);
});

test("light edit: a non-string reply falls back to the rules text", async () => {
  const { lightEdit } = lightEditHarness({ not: "text" });
  const result = await createIntake({ transcript: TWELVE_WORDS, lightEdit }).intake.complete(completedWav);
  assert.equal(result.text, "We should probably ship on monday because the tests are still flaky.");
});

test("light edit: 11 words skip the model, 12 words call it", async () => {
  const short = lightEditHarness((text) => text);
  await createIntake({ transcript: ELEVEN_WORDS, lightEdit: short.lightEdit }).intake.complete(completedWav);
  assert.equal(short.calls.length, 0);

  const long = lightEditHarness((text) => text);
  await createIntake({ transcript: TWELVE_WORDS, lightEdit: long.lightEdit }).intake.complete(completedWav);
  assert.equal(long.calls.length, 1);
});

test("light edit: a non-English dictation never reaches the model", async () => {
  const { calls, lightEdit } = lightEditHarness((text) => text);
  await createIntake({
    transcript: "Wir sollten am Montag liefern weil die Tests noch nicht stabil sind und wir noch drei Dinge brauchen",
    language: "de",
    lightEdit,
  }).intake.complete(completedWav);
  assert.equal(calls.length, 0);
});

test("light edit: a one-line field keeps its missing final full stop", async () => {
  const { lightEdit } = lightEditHarness("We should probably ship on Monday, because the tests are still flaky.");
  const result = await createIntake({ transcript: TWELVE_WORDS, isOneLineField: true, lightEdit }).intake.complete(completedWav);
  assert.equal(result.text, "We should probably ship on Monday, because the tests are still flaky");
});

test("light edit: user term corrections survive a model that re-cased them", async () => {
  const { lightEdit } = lightEditHarness("We should ship on monday, because the zazan tests are still flaky.");
  const result = await createIntake({
    transcript: "we should ship on monday because the sazan tests are still flaky",
    corrections: { getEntries: () => [{ heard: "zazan", write: "Zazan" }, { heard: "sazan", write: "Zazan" }] },
    lightEdit,
  }).intake.complete(completedWav);
  assert.equal(result.text, "We should ship on monday, because the Zazan tests are still flaky.");
});

test("light edit: a correction whose written form contains the heard form is not applied twice", async () => {
  const { lightEdit } = lightEditHarness("We should ship on monday, because the next.js tests are still flaky.");
  const result = await createIntake({
    transcript: "we should ship on monday because the next tests are still flaky",
    corrections: { getEntries: () => [{ heard: "next", write: "Next.js" }] },
    lightEdit,
  }).intake.complete(completedWav);
  assert.equal(result.text, "We should ship on monday, because the Next.js tests are still flaky.");
});

test("light edit: no original is kept when the post-process script changed the text", async () => {
  const { lightEdit } = lightEditHarness("We should probably ship on Monday, because the tests are still flaky.");
  const changed = createIntake({
    transcript: TWELVE_WORDS,
    lightEdit,
    postProcess: { run: async (text) => text.replace("Monday", "[redacted]") },
  });
  const result = await changed.intake.complete(completedWav);
  assert.equal(result.text, "We should probably ship on [redacted], because the tests are still flaky.");
  assert.equal(result.original, undefined);

  const unchanged = createIntake({ transcript: TWELVE_WORDS, lightEdit, postProcess: { run: async (text) => text } });
  const kept = await unchanged.intake.complete(completedWav);
  assert.equal(kept.original, "We should probably ship on monday because the tests are still flaky.");
});
