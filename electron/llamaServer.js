const path = require("path");
const { resourcesRoot } = require("./paths");
const { resolveModelPath } = require("./modelStore");
const { createModelSupervisor } = require("./modelSupervisor");

const HOST = "127.0.0.1";

// One llama-server process for one role: the resident rewrite model (2,048
// tokens, port 8179) and the on-demand summary model (8,192 tokens, port
// 8180) differ only in the values passed here.
function createLlamaServer({
  roleName,
  modelFile,
  port,
  contextSize,
  root = resourcesRoot(),
  createSupervisor = createModelSupervisor,
}) {
  // llama-server links its dylibs with an @loader_path rpath (see
  // fetch-llama.sh), so it has to run from inside the directory it was
  // extracted into, not just anywhere on disk.
  const binaryPath = path.join(root, "bin", "llama", "llama-server");

  let supervisor = null;

  // The weight path is resolved at start(): a packaged app downloads it to
  // userData on first run (#249), so it may not be in place at module load.
  function ensureSupervisor() {
    if (supervisor) return supervisor;
    supervisor = createSupervisor({
      roleName,
      command: binaryPath,
      args: [
        "--model", resolveModelPath(modelFile, { bundledDir: path.join(root, "models") }),
        "--host", HOST,
        "--port", String(port),
        "--ctx-size", String(contextSize),
      ],
    });
    return supervisor;
  }

  return {
    start: () => ensureSupervisor().start(),
    stop: () => supervisor?.stop(),
    // #254: "failed" once it is crash-looping; "starting" until the first
    // spawn; "running" while a process is up (readiness is a separate HTTP
    // probe in main.js).
    status: () => (supervisor ? supervisor.status() : "starting"),
    onStatusChange: (listener) => ensureSupervisor().onStatusChange(listener),
    restart: () => ensureSupervisor().restart(),
    healthUrl: () => `http://${HOST}:${port}/health`,
    chatCompletionsUrl: () => `http://${HOST}:${port}/v1/chat/completions`,
  };
}

module.exports = { createLlamaServer };
