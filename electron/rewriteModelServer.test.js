const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const rewriteModelServer = require("./rewriteModelServer");
const { newLocalServerAccess, MIN_PORT, MAX_PORT } = require("./localServerAccess");

const RESOURCES_ROOT = path.join(__dirname, "..", "resources");
const LLAMA_DIR = path.join(RESOURCES_ROOT, "bin", "llama");
const BIN_PATH = path.join(LLAMA_DIR, "llama-server");
const MODEL_PATH = path.join(RESOURCES_ROOT, "models", "Qwen3-1.7B-Q4_K_M.gguf");
const INTEGRATION_TEST_PORT = 18179;
const hasRewriteModelBinary = process.platform === "darwin" && fs.existsSync(BIN_PATH);
const hasRewriteModelAssets = hasRewriteModelBinary && fs.existsSync(MODEL_PATH);
const binarySkipReason = hasRewriteModelBinary
  ? undefined
  : "rewrite model server binary is missing - run `npm run build:llama`";
const assetSkipReason = hasRewriteModelAssets
  ? undefined
  : "rewrite model server artifacts are missing - run `npm run build:llama`";

test("bundled rewrite model server launches without an unavailable macOS RDMA dependency", {
  skip: binarySkipReason,
}, () => {
  assert.doesNotThrow(() =>
    execFileSync(BIN_PATH, ["--help"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }),
  );
});

const ACCESS = { port: 51234, apiKey: "per-launch-key" };

// Source: OPEN-111 group D - a fixed port and no key left the model open to any local process.
test("configures the resident rewrite model server on loopback with a 2048-token context, a random port and a per-launch key", () => {
  let supervisorOptions;
  const events = [];
  const server = rewriteModelServer.createRewriteModelServer({
    root: "/tmp/openstream-resources",
    access: ACCESS,
    createSupervisor: (options) => {
      supervisorOptions = options;
      return {
        start: () => events.push("start"),
        stop: () => events.push("stop"),
      };
    },
  });

  server.start();
  server.stop();

  assert.equal(supervisorOptions.roleName, "rewrite model server");
  assert.equal(supervisorOptions.command, "/tmp/openstream-resources/bin/llama/llama-server");
  assert.deepEqual(supervisorOptions.args, [
    "--model", "/tmp/openstream-resources/models/Qwen3-1.7B-Q4_K_M.gguf",
    "--host", "127.0.0.1",
    "--port", "51234",
    "--ctx-size", "2048",
  ]);
  assert.equal(server.chatCompletionsUrl(), "http://127.0.0.1:51234/v1/chat/completions");
  assert.equal(server.apiKey, "per-launch-key");
  assert.equal(supervisorOptions.env.LLAMA_API_KEY, "per-launch-key");
  assert.ok(!supervisorOptions.args.includes("per-launch-key"), "the key must stay out of argv, where ps shows it");
  assert.deepEqual(events, ["start", "stop"]);
});

test("each launch gets its own port and key, never the old fixed 8179", () => {
  const a = newLocalServerAccess();
  const b = newLocalServerAccess();
  assert.ok(a.port >= MIN_PORT && a.port <= MAX_PORT);
  assert.notEqual(a.port, 8179);
  assert.notEqual(a.apiKey, b.apiKey);
  assert.match(a.apiKey, /^[0-9a-f]{48}$/);
});

async function waitUntilReady(healthUrl, deadline) {
  while (Date.now() < deadline) {
    try {
      const res = await fetch(healthUrl);
      if (res.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("rewrite model server did not become ready in time");
}

// Confirms the #14 round trip for real: starts the fetched rewrite model server
// against the fetched model, and gets an actual completion back over HTTP.
// Skipped when `npm run build:llama` hasn't fetched the assets (e.g. a
// clean checkout that hasn't run postinstall).
test(
  "rewrite model server starts and answers a chat completion over HTTP",
  { skip: assetSkipReason },
  async () => {
    const server = rewriteModelServer.createRewriteModelServer({ access: { port: INTEGRATION_TEST_PORT, apiKey: "integration-key" } });
    server.start();
    try {
      await waitUntilReady(server.healthUrl(), Date.now() + 60_000);

      const res = await fetch(server.chatCompletionsUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer integration-key" },
        body: JSON.stringify({
          messages: [{ role: "user", content: "Reply with the single word: banana" }],
          max_tokens: 16,
          temperature: 0,
          // Qwen3 spends a short budget inside its reasoning block unless thinking is off, as the product's adapters send it.
          chat_template_kwargs: { enable_thinking: false },
        }),
      });
      assert.equal(res.status, 200);

      const body = await res.json();
      const content = body.choices[0].message.content;
      assert.match(content, /banana/i);
    } finally {
      server.stop();
    }
  }
);
