// Intent: OPEN-32 approved plan part 1 - "every output word must be one the
// speaker said, in order; removals are capped at one word in six; otherwise
// the rules text is pasted". The model's wording is not deterministic, so
// these pin the check and the HTTP contract, not what a model says.
const test = require("node:test");
const assert = require("node:assert/strict");
const { checkEdit, createLightEditHttpAdapter, words, MAX_WORDS } = require("./lightEdit");

// The captain's own dictation (see cleanup/fixtures/real-dictation.json).
const REAL =
  "And then also I'm not really happy in the formatting of the output, so when someone speaks the text shows you need to be formatted. Think about a way we can do this of preserving keeping the posture and preserving the freeness Because right now I'm transcribing but I'm having to go back and change the changing the.";

test("accepts the edit Qwen3 1.7B made to the real dictation: only a sentence break and a capital moved", () => {
  const edited = REAL.replace("the freeness Because", "the freeness. Because");
  assert.deepEqual(checkEdit(REAL, edited), { ok: true, removed: 0 });
});

test("rejects a model that changed the ending to 'change the formatting' (SmolLM2 in OPEN-32)", () => {
  const edited = REAL.replace("change the changing the.", "change the formatting.");
  assert.deepEqual(checkEdit(REAL, edited), { ok: false, reason: "words-changed" });
});

test("rejects a swapped word: 'in the formatting' -> 'with the formatting' (Qwen3 4B in OPEN-32)", () => {
  const edited = REAL.replace("happy in the formatting", "happy with the formatting");
  assert.deepEqual(checkEdit(REAL, edited), { ok: false, reason: "words-changed" });
});

test("rejects reordered words even when every word was said", () => {
  assert.equal(checkEdit("we could move the call", "the call we could move").ok, false);
});

test("accepts removing repeats and a restart within one word in six", () => {
  const input =
    "the bug happens when you open the settings and then you go to the history and you press clear and it it doesn't ask first it just wipes everything which is not great";
  const edited =
    "The bug happens when you open the settings and then go to the history and press clear. It doesn't ask first, it just wipes everything, which is not great.";
  const verdict = checkEdit(input, edited);
  assert.equal(verdict.ok, true);
  assert.equal(verdict.removed, 4);
});

test("rejects removing more than one word in six, floored", () => {
  const input = "one two three four five six seven eight nine ten eleven twelve";
  assert.equal(checkEdit(input, "one two three four five six seven eight nine ten").ok, true);
  assert.deepEqual(checkEdit(input, "one two three four five six seven eight nine"), {
    ok: false,
    reason: "too-many-removed",
  });
});

test("rejects an empty reply", () => {
  assert.deepEqual(checkEdit("some words here", "  "), { ok: false, reason: "empty" });
});

test("ignores case, punctuation, curly apostrophes and hyphen splits", () => {
  assert.equal(checkEdit("it's a rules based thing", "It’s a rules-based thing.").ok, true);
});

test("words() keeps digits and accented letters", () => {
  assert.deepEqual(words("José paid $5.50"), ["josé", "paid", "5", "50"]);
});

function replying(content, captured = {}) {
  return async (url, init) => {
    captured.url = url;
    captured.body = JSON.parse(init.body);
    captured.signal = init.signal;
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) };
  };
}

function adapter(overrides = {}) {
  return createLightEditHttpAdapter({
    chatCompletionsUrl: () => "http://127.0.0.1:8179/v1/chat/completions",
    timeoutSignal: (ms) => ({ ms }),
    ...overrides,
  });
}

test("sends the text with two worked examples, thinking off, temperature 0", async () => {
  const captured = {};
  const reply = await adapter({ fetchImpl: replying("Hello there.", captured) }).edit("hello there");
  assert.equal(reply, "Hello there.");
  assert.equal(captured.body.temperature, 0);
  assert.deepEqual(captured.body.chat_template_kwargs, { enable_thinking: false });
  const roles = captured.body.messages.map((m) => m.role);
  assert.deepEqual(roles, ["system", "user", "assistant", "user", "assistant", "user"]);
  assert.equal(captured.body.messages.at(-1).content, "hello there");
});

test("flattens model line breaks and drops a reasoning block", async () => {
  const reply = await adapter({
    fetchImpl: replying("<think>hmm</think>\nHello there.\n\nGeneral Kenobi."),
  }).edit("hello there general kenobi");
  assert.equal(reply, "Hello there. General Kenobi.");
});

test("the timeout grows with the dictation length", async () => {
  const captured = {};
  const a = adapter({ fetchImpl: replying("x", captured), baseTimeoutMs: 1000, perWordTimeoutMs: 10 });
  await a.edit("one two three four five");
  assert.equal(captured.signal.ms, 1050);
});

test("refuses text longer than the model context allows without calling the server", async () => {
  let called = false;
  const a = adapter({ fetchImpl: async () => { called = true; } });
  await assert.rejects(a.edit(Array(MAX_WORDS + 1).fill("word").join(" ")), /too long/);
  assert.equal(called, false);
});

test("a server error status rejects", async () => {
  const a = adapter({ fetchImpl: async () => ({ ok: false, status: 503 }) });
  await assert.rejects(a.edit("hello there"), /503/);
});
