// The light edit (ADR-0005): after rules cleanup, a small local model may fix
// punctuation, capitals, run-ons and abandoned starts in a long dictation.
// The model is never trusted with the speaker's words, so every reply goes
// through checkEdit() and anything that is not the same words in the same
// order - minus a capped number of removals - is thrown away.

const SYSTEM_PROMPT = [
  "You format dictated speech into written text. Keep the speaker's own words, in their order, in their voice. You may only:",
  "- add or fix punctuation and capital letters,",
  "- split run-on speech into sentences,",
  "- delete words the speaker abandoned, restarted or repeated by mistake (for example \"go back and change the changing the\" becomes \"go back and change the\").",
  "Never add a word, never swap a word for a synonym, never reorder, never summarise. If unsure, keep the word.",
  "Reply with the formatted text only.",
].join("\n");

// Two worked examples, not one: a single example anchors the model onto its
// own wording (seen in testing with a single example).
const EXAMPLES = [
  {
    user: "so yeah I was going to say that we we could maybe move the call to to tuesday if that works for you or or wednesday",
    assistant: "So yeah, I was going to say that we could maybe move the call to Tuesday if that works for you, or Wednesday.",
  },
  {
    user: "the report is mostly done I just need to fix the the I need to add the charts and then send it over",
    assistant: "The report is mostly done. I just need to add the charts and then send it over.",
  },
];

// A 1.7B Q4_K_M model generated about 68 tokens/s (about 17 ms a word) in a
// local llama-server on an Apple Silicon laptop, so a reply this long already
// takes about 4-5 s. Above it the edit is skipped:
// the wait would be far past the one-second budget for text the rules
// already made readable. It also keeps prompt + examples + reply inside
// llama-server's 2048-token context (rewriteModelServer.js).
const MAX_WORDS = 200;

function words(text) {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^\p{L}\p{N}'\s-]/gu, " ")
    .replace(/-/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function isSubsequence(output, input) {
  let at = 0;
  for (const word of output) {
    while (at < input.length && input[at] !== word) at++;
    if (at === input.length) return false;
    at++;
  }
  return true;
}

/**
 * Accepts a model edit only if every output word is a word of the input, in
 * order, and at most maxRemovalRatio of the input's words were dropped.
 * Case and punctuation are the point of the edit, so they are not compared.
 *
 * @returns {{ok: true, removed: number} | {ok: false, reason: string}}
 */
function checkEdit(input, output, { maxRemovalRatio = 1 / 6 } = {}) {
  const inputWords = words(input);
  const outputWords = words(output);
  if (outputWords.length === 0) return { ok: false, reason: "empty" };
  if (!isSubsequence(outputWords, inputWords)) return { ok: false, reason: "words-changed" };
  const removed = inputWords.length - outputWords.length;
  if (removed > Math.floor(inputWords.length * maxRemovalRatio)) {
    return { ok: false, reason: "too-many-removed" };
  }
  return { ok: true, removed };
}

// Qwen3 can emit a reasoning block even with thinking disabled in the
// template; drop it rather than let it fail the word check.
function stripThinking(reply) {
  return reply.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

function createLightEditHttpAdapter(options) {
  const {
    chatCompletionsUrl,
    fetchImpl = fetch,
    // A flat floor (the ~330-token prompt takes about 0.5 s to read) plus a
    // per-word allowance of roughly 1.5x the measured 17 ms a word: a flat
    // limit would abort every long dictation.
    baseTimeoutMs = 1500,
    perWordTimeoutMs = 30,
    // Same reason as breakPlacementHttpAdapter: AbortSignal.timeout's
    // unref'd timer trips node --test on Node 22.
    timeoutSignal = (ms) => AbortSignal.timeout(ms),
  } = options;
  if (typeof chatCompletionsUrl !== "function") {
    throw new Error("Light-edit HTTP adapter requires a chatCompletionsUrl function");
  }

  // Resolves to the model's reply, or throws. It does not judge the reply:
  // the caller runs checkEdit against the text it sent.
  async function edit(text) {
    const wordCount = words(text).length;
    if (wordCount > MAX_WORDS) throw new Error(`too long for the edit (${wordCount} words)`);
    const shots = EXAMPLES.flatMap((example) => [
      { role: "user", content: example.user },
      { role: "assistant", content: example.assistant },
    ]);
    const response = await fetchImpl(chatCompletionsUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: timeoutSignal(baseTimeoutMs + perWordTimeoutMs * wordCount),
      body: JSON.stringify({
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          ...shots,
          { role: "user", content: text },
        ],
        // Punctuation adds tokens beyond the words, and a word can be several tokens; 3 a word plus 64 is generous.
        max_tokens: Math.min(900, wordCount * 3 + 64),
        temperature: 0,
        stream: false,
        // Qwen3 reasons before answering unless told not to.
        chat_template_kwargs: { enable_thinking: false },
      }),
    });
    if (!response.ok) throw new Error(`rewrite model server returned ${response.status}`);
    const body = await response.json();
    const reply = body?.choices?.[0]?.message?.content;
    if (typeof reply !== "string") throw new Error("rewrite model server returned an invalid edit reply");
    // Paragraph breaks are placed separately; a model-made line break would
    // bypass break safety, so the edit is one paragraph.
    return stripThinking(reply).replace(/\s*\n\s*/g, " ");
  }

  return { edit };
}

module.exports = { createLightEditHttpAdapter, checkEdit, words, MAX_WORDS };
