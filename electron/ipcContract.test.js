const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");

// main.js IPC wiring had no tests: a renamed channel failed silently. The
// wire between each preload bridge and main.js must hold on both sides.
const PRELOADS = ["preload.js", "capture/capturePreload.js", "overlay/overlayPreload.js"];

// Loads a preload against a stub electron and calls every function it
// exposes, recording the channel each one puts on the wire.
function wireOf(preloadFile) {
  const wire = { invoke: new Set(), send: new Set(), on: new Set() };
  const ipcRenderer = {
    invoke: (channel) => { wire.invoke.add(channel); return Promise.resolve(); },
    send: (channel) => { wire.send.add(channel); },
    on: (channel) => { wire.on.add(channel); },
    removeListener: () => {},
  };
  let exposed;
  const electron = {
    ipcRenderer,
    webUtils: { getPathForFile: () => "" },
    contextBridge: { exposeInMainWorld: (_name, api) => { exposed = api; } },
  };
  const realLoad = Module._load;
  Module._load = function (request, ...rest) {
    return request === "electron" ? electron : realLoad.call(this, request, ...rest);
  };
  const file = path.join(__dirname, preloadFile);
  try {
    delete require.cache[file];
    require(file);
  } finally {
    Module._load = realLoad;
  }
  (function walk(node) {
    for (const value of Object.values(node)) {
      if (typeof value === "function") value(() => {});
      else walk(value);
    }
  })(exposed);
  return wire;
}

function channelsIn(source, pattern) {
  return new Set([...source.matchAll(pattern)].map((match) => match[1]));
}

const mainSource = fs.readFileSync(path.join(__dirname, "main.js"), "utf8");
const handled = channelsIn(mainSource, /handleFromWindow\("([^"]+)"/g);
const listened = channelsIn(mainSource, /ipcMain\.on\("([^"]+)"/g);
const pushed = channelsIn(mainSource, /webContents\.send\("([^"]+)"/g);
// The settings shortcut capture replies on the sender, not a window.
const replied = channelsIn(mainSource, /sender\.send\("([^"]+)"/g);

const wires = PRELOADS.map(wireOf);
const union = (key) => new Set(wires.flatMap((wire) => [...wire[key]]));

test("every channel a bridge invokes has a handleFromWindow in main.js", () => {
  assert.deepEqual([...union("invoke")].filter((c) => !handled.has(c)), []);
});

test("every handleFromWindow in main.js is reachable from a bridge", () => {
  assert.deepEqual([...handled].filter((c) => !union("invoke").has(c)), []);
});

test("every channel a bridge sends has an ipcMain.on in main.js, and vice versa", () => {
  assert.deepEqual([...union("send")].filter((c) => !listened.has(c)), []);
  assert.deepEqual([...listened].filter((c) => !union("send").has(c)), []);
});

test("every channel a bridge subscribes to is pushed by main.js, and vice versa", () => {
  const sent = new Set([...pushed, ...replied]);
  assert.deepEqual([...union("on")].filter((c) => !sent.has(c)), []);
  assert.deepEqual([...sent].filter((c) => !union("on").has(c)), []);
});

test("main.js registers every invoke handler through the sender check", () => {
  assert.equal(mainSource.match(/ipcMain\.handle\(/g)?.length, 1, "only handleFromWindow itself may call ipcMain.handle");
});
