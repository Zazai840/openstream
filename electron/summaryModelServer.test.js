const test = require("node:test");
const assert = require("node:assert/strict");
const { createSummaryModelServer } = require("./summaryModelServer");

function setup({ healthy = true, status = "running" } = {}) {
  const events = [];
  const server = createSummaryModelServer({
    root: "/app",
    ensure: async ({ models }) => events.push(`ensure ${models[0].file}`),
    createSupervisor: ({ args }) => ({
      start: () => events.push(`start ${args.join(" ")}`),
      stop: () => events.push("stop"),
      status: () => status,
    }),
    fetchImpl: async (url) => {
      if (url.endsWith("/health")) return { ok: healthy };
      return { ok: true, json: async () => ({ choices: [{ message: { content: "reply" } }] }) };
    },
    wait: async () => {},
    readyTimeoutMs: 1000,
  });
  return { server, events };
}

// Source: OPEN-43 - the 4B model runs in its own larger-window llama-server,
// loaded only while summarising.
test("downloads the model, starts a server with the larger window, runs the job, stops it", async () => {
  const { server, events } = setup();
  const reply = await server.run((complete) => complete([{ role: "user", content: "hi" }]));
  assert.equal(reply, "reply");
  assert.equal(events[0], "ensure Qwen3-4B-Q4_K_M.gguf");
  assert.match(events[1], /--ctx-size 8192/);
  assert.equal(events.at(-1), "stop");
});

// Source: OPEN-111 group D.
test("the summary server gets a fresh port and key per run, and the job's requests carry the key", async () => {
  const seen = { supervisors: [], auth: [] };
  let n = 0;
  const server = createSummaryModelServer({
    root: "/app",
    ensure: async () => {},
    newAccess: () => ({ port: 50000 + ++n, apiKey: `key-${n}` }),
    createSupervisor: (o) => {
      seen.supervisors.push(o);
      return { start() {}, stop() {}, status: () => "running" };
    },
    fetchImpl: async (url, init) => {
      if (url.endsWith("/health")) return { ok: true };
      seen.auth.push([url, init.headers.Authorization]);
      return { ok: true, json: async () => ({ choices: [{ message: { content: "r" } }] }) };
    },
    wait: async () => {},
  });
  await server.run((complete) => complete([{ role: "user", content: "hi" }]));
  await server.run((complete) => complete([{ role: "user", content: "hi" }]));
  assert.deepEqual(seen.supervisors.map((s) => s.env.LLAMA_API_KEY), ["key-1", "key-2"]);
  assert.ok(seen.supervisors[0].args.includes("50001") && seen.supervisors[1].args.includes("50002"));
  assert.deepEqual(seen.auth, [
    ["http://127.0.0.1:50001/v1/chat/completions", "Bearer key-1"],
    ["http://127.0.0.1:50002/v1/chat/completions", "Bearer key-2"],
  ]);
});

test("the server is stopped when the job fails", async () => {
  const { server, events } = setup();
  await assert.rejects(server.run(async () => { throw new Error("boom"); }), /boom/);
  assert.equal(events.at(-1), "stop");
});

test("a model that never becomes healthy is an error, and the server is stopped", async () => {
  const { server, events } = setup({ healthy: false });
  await assert.rejects(server.run(async () => "x"), /did not finish loading/);
  assert.equal(events.at(-1), "stop");
});

test("a crash-looping server is reported rather than waited on", async () => {
  const { server } = setup({ healthy: false, status: "failed" });
  await assert.rejects(server.run(async () => "x"), /keeps crashing/);
});
