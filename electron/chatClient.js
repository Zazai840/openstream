// The one POST to a llama-server's /v1/chat/completions shared by break
// placement, the light edit and the call summary. Resolves to the reply
// text, or throws.
async function chatCompletion({
  url,
  messages,
  maxTokens,
  temperature = 0,
  timeoutMs,
  // #186: AbortSignal.timeout()'s internal timer is unref()'d by design,
  // which trips node --test's "is there work left?" heuristic on Node 22.
  // Injectable so a test can drive the abort itself, no real clock.
  timeoutSignal = (ms) => AbortSignal.timeout(ms),
  fetchImpl = fetch,
  apiKey,
  extraBody = {},
  server = "rewrite model server",
}) {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    signal: timeoutSignal(timeoutMs),
    body: JSON.stringify({
      messages,
      max_tokens: maxTokens,
      temperature,
      stream: false,
      // Qwen3 reasons before answering unless told not to, which would spend
      // a small token budget on a reasoning block.
      chat_template_kwargs: { enable_thinking: false },
      ...extraBody,
    }),
  });
  if (!response.ok) throw new Error(`${server} returned ${response.status}`);
  const reply = (await response.json())?.choices?.[0]?.message?.content;
  if (typeof reply !== "string") throw new Error(`${server} returned no reply`);
  return reply;
}

module.exports = { chatCompletion };
