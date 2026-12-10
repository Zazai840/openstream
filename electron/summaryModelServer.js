const path = require("path");
const { resourcesRoot } = require("./paths");
const { resolveModelPath, SUMMARY_MODEL, ensureModels } = require("./modelStore");
const { createModelSupervisor } = require("./modelSupervisor");
const { chatCompletion } = require("./chatClient");
const { newLocalServerAccess } = require("./localServerAccess");

// The meeting summary model: Qwen3 4B in its own llama-server, started for one
// summary and stopped right after. It is separate from the resident rewrite
// server because a call needs a far larger context window than dictation's
// 2,048 tokens, and ~3 GB of memory should only be held while summarising.
const HOST = "127.0.0.1";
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
  newAccess = newLocalServerAccess,
  readyTimeoutMs = READY_TIMEOUT_MS,
} = {}) {
  const binaryPath = path.join(root, "bin", "llama", "llama-server");

  async function waitUntilHealthy(supervisor, base) {
    for (let waited = 0; waited < readyTimeoutMs; waited += 500) {
      if (supervisor.status() === "failed") throw new Error("the summary model server keeps crashing");
      try {
        if ((await fetchImpl(`${base}/health`)).ok) return;
      } catch {
        // not listening yet
      }
      await wait(500);
    }
    throw new Error("the summary model did not finish loading");
  }

  const completer = (base, apiKey) => (messages) =>
    chatCompletion({
      url: `${base}/v1/chat/completions`,
      apiKey,
      fetchImpl,
      messages,
      maxTokens: 1500,
      temperature: 0.2,
      timeoutMs: REQUEST_TIMEOUT_MS,
      extraBody: { response_format: { type: "json_object" } },
      server: "the summary model server",
    });

  // Downloads the weights the first time, runs `job(complete)` with the model
  // up, and always stops it. onProgress gets modelStore's progress events.
  async function run(job, { onProgress } = {}) {
    await ensure({ models: [SUMMARY_MODEL], onProgress });
    // A fresh port and key for every summary, since the server lives for one.
    const { port, apiKey } = newAccess();
    const base = `http://${HOST}:${port}`;
    const supervisor = createSupervisor({
      roleName: "summary model server",
      command: binaryPath,
      env: { LLAMA_API_KEY: apiKey },
      args: [
        "--model", resolveModelPath(SUMMARY_MODEL.file, { bundledDir: path.join(root, "models") }),
        "--host", HOST,
        "--port", String(port),
        "--ctx-size", String(CONTEXT_SIZE),
      ],
    });
    supervisor.start();
    try {
      await waitUntilHealthy(supervisor, base);
      return await job(completer(base, apiKey));
    } finally {
      supervisor.stop();
    }
  }

  return { run };
}

module.exports = { createSummaryModelServer, CONTEXT_SIZE };
