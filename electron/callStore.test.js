const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createCallStore } = require("./callStore");

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "calls-"));
  const store = createCallStore({ dir });
  const add = (id, startedAt) => {
    fs.mkdirSync(path.join(dir, id));
    const micPath = path.join(dir, id, "mic.wav");
    const appPath = path.join(dir, id, "app.wav");
    fs.writeFileSync(micPath, "m");
    fs.writeFileSync(appPath, "a");
    return store.save({ id, startedAt, endedAt: startedAt + 1, micPath, appPath, speakerNames: {} });
  };
  return { dir, store, add };
}

test("calls list newest first and a folder without call.json is ignored", () => {
  const { dir, store, add } = setup();
  add("old", 1);
  add("new", 2);
  fs.mkdirSync(path.join(dir, "stray"));
  assert.deepEqual(store.list().map((c) => c.id), ["new", "old"]);
});

// Source: OPEN-43 question 3 - delete the call audio once the transcript is saved.
test("deleting the audio removes both recordings and keeps the call", () => {
  const { store, add } = setup();
  const call = add("a", 1);
  store.deleteAudio("a");
  assert.equal(fs.existsSync(call.micPath), false);
  assert.equal(fs.existsSync(call.appPath), false);
  assert.equal(store.get("a").audioDeleted, true);
});

test("renaming a speaker stores the name; an empty name restores the label", () => {
  const { store, add } = setup();
  add("a", 1);
  assert.deepEqual(store.renameSpeaker("a", "Speaker 2", "  Priya ").speakerNames, { "Speaker 2": "Priya" });
  assert.deepEqual(store.renameSpeaker("a", "Speaker 2", "").speakerNames, {});
});

test("an id that climbs out of the calls folder is refused", () => {
  const { dir, store } = setup();
  const outside = path.join(path.dirname(dir), "outside-" + path.basename(dir));
  fs.mkdirSync(outside);
  store.remove(`../${path.basename(outside)}`);
  assert.equal(fs.existsSync(outside), true);
  assert.equal(store.get("../x"), null);
});
