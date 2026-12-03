// Source: the captain's plan for History - each dictation shows the app's
// name, falling back to its bundle ID when the name is unknown.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createAppNameLookup } = require("./appNames");

test("names an app from the folder Spotlight finds it in", async () => {
  const lookup = createAppNameLookup({
    find: async () => "/System/Applications/Mail.app\n",
  });
  assert.deepEqual(await lookup.lookup(["com.apple.mail"]), { "com.apple.mail": "Mail" });
});

test("returns null for an app Spotlight cannot find, so the window shows the ID", async () => {
  const lookup = createAppNameLookup({ find: async () => "" });
  assert.deepEqual(await lookup.lookup(["com.example.gone"]), { "com.example.gone": null });
});

test("never sends a string that is not a bundle ID to Spotlight", async () => {
  const asked = [];
  const lookup = createAppNameLookup({
    find: async (id) => {
      asked.push(id);
      return "";
    },
  });
  const result = await lookup.lookup(['x" || kMDItemKind == "*', "", 7, "com.apple.Notes"]);
  assert.deepEqual(asked, ["com.apple.Notes"]);
  assert.equal(result["com.apple.Notes"], null);
});

test("asks Spotlight once per ID, remembering a miss as well", async () => {
  let calls = 0;
  const lookup = createAppNameLookup({
    find: async () => {
      calls += 1;
      return "";
    },
  });
  await lookup.lookup(["com.example.a"]);
  await lookup.lookup(["com.example.a"]);
  assert.equal(calls, 1);
});
