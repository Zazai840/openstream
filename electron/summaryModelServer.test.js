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
