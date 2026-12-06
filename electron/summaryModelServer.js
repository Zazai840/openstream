const { resourcesRoot } = require("./paths");
const { SUMMARY_MODEL, ensureModels } = require("./modelStore");
const { createModelSupervisor } = require("./modelSupervisor");
const { createLlamaServer } = require("./llamaServer");
const { chatCompletion } = require("./chatClient");

// The meeting summary model: Qwen3 4B in its own llama-server, started for one
// summary and stopped right after. It is separate from the resident rewrite
// server because a call needs a far larger context window than dictation's
// 2,048 tokens, and ~3 GB of memory should only be held while summarising.
const PORT = 8180;
const CONTEXT_SIZE = 8192;
// Loading 2.5 GB of weights; generous because the point is not to give up on a
// slow disk.
const READY_TIMEOUT_MS = 3 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10 * 60 * 1000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createSummaryModelServer({
  root = resourcesRoot(),
  createSupervisor = createModelSupervisor,
  fetchImpl = fetch,
  ensure = ensureModels,
  wait = sleep,
  port = PORT,
  readyTimeoutMs = READY_TIMEOUT_MS,
} = {}) {
  async function waitUntilHealthy(llama) {
    for (let waited = 0; waited < readyTimeoutMs; waited += 500) {
      if (llama.status() === "failed") throw new Error("the summary model server keeps crashing");
      try {
        if ((await fetchImpl(llama.healthUrl())).ok) return;
      } catch {
        // not listening yet
      }
      await wait(500);
    }
    throw new Error("the summary model did not finish loading");
  }

  const complete = (messages, llama) =>
    chatCompletion({
      url: llama.chatCompletionsUrl(),
      fetchImpl,
      messages,
      maxTokens: 1500,
      temperature: 0.2,
      timeoutMs: REQUEST_TIMEOUT_MS,
      extraBody: { response_format: { type: "json_object" } },
      server: "summary model server",
    });

  // Downloads the weights the first time, runs `job(complete)` with the model
  // up, and always stops it. onProgress gets modelStore's progress events.
  async function run(job, { onProgress } = {}) {
    await ensure({ models: [SUMMARY_MODEL], onProgress });
    // A fresh launcher per run so an earlier run's crash count never leaks in.
    const llama = createLlamaServer({
      roleName: "summary model server",
      modelFile: SUMMARY_MODEL.file,
      port,
      contextSize: CONTEXT_SIZE,
      root,
      createSupervisor,
    });
    llama.start();
    try {
      await waitUntilHealthy(llama);
      return await job((messages) => complete(messages, llama));
    } finally {
      llama.stop();
    }
  }

  return { run };
}

module.exports = { createSummaryModelServer };
