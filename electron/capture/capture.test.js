// Intent: the user's report "there is currently no transcription taking place" -
// the microphone stream stayed bound to headphones that had disconnected.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const recordingBuffer = require("./recordingBuffer");

const SOURCE = fs.readFileSync(path.join(__dirname, "capture.js"), "utf8");
const BUILT_IN = 1;
const HEADSET = 2;
const settle = () => new Promise((resolve) => setImmediate(resolve));

// Runs the real capture.js against a fake microphone. Every audio frame
// carries the number of the device it came from.
async function launch() {
  const world = { default: HEADSET, pendingOpens: [], streams: [], nodes: [], recordings: [], errors: 0 };
  const handlers = {};
  const on = (name) => (callback) => (handlers[name] = callback);
  let onDeviceChange = () => {};
  // capture.js's tail fallback: fires when a dead stream never fills the tail.
  let tailTimer = null;

  function openedStream() {
    const track = { device: world.default, stopped: false, onended: null };
    track.stop = () => (track.stopped = true);
    const stream = { track, getTracks: () => [track] };
    world.streams.push(stream);
    return stream;
  }

  vm.runInNewContext(SOURCE, {
    window: {
      recordingBuffer,
      capture: {
        onStart: on("start"),
        onStop: on("stop"),
        onCancel: on("cancel"),
        onSetDevice: on("setDevice"),
        sendReady() {},
        sendSoundLevel() {},
        sendRecording: (wav) => world.recordings.push(new Int16Array(wav, 44)),
        sendError: () => world.errors++,
      },
    },
    navigator: {
      mediaDevices: {
        addEventListener: (name, callback) => name === "devicechange" && (onDeviceChange = callback),
        getUserMedia: () =>
          new Promise((resolve, reject) =>
            world.pendingOpens.push({ succeed: () => resolve(openedStream()), fail: () => reject(new Error("no device")) }),
          ),
      },
    },
    AudioContext: class {
      sampleRate = recordingBuffer.SAMPLE_RATE;
      audioWorklet = { addModule: async () => {} };
      createMediaStreamSource = (stream) => ({ connect: (node) => (node.stream = stream) });
      close = async () => {};
    },
    AudioWorkletNode: class {
      port = { onmessage: null };
      constructor() {
        world.nodes.push(this);
      }
      disconnect() {}
    },
    setTimeout: (callback) => (tailTimer = callback),
    clearTimeout: () => (tailTimer = null),
    console: { error() {} },
  });

  // 100 ms of audio from every stream whose device is still there.
  function hear() {
    for (const node of world.nodes) {
      const track = node.stream?.track;
      if (!track || track.stopped || track.dead || (track.device === HEADSET && world.default !== HEADSET)) continue;
      node.port.onmessage?.({ data: new Float32Array(1600).fill(track.device / 10) });
    }
  }

  let held = false;
  // The key can be held with nothing recording: a press that reported an error.
  let recording = false;
  const events = {
    unplug() {
      if (world.default !== HEADSET) return;
      world.default = BUILT_IN;
      for (const { track } of world.streams) if (track.device === HEADSET && !track.stopped) track.onended?.();
      onDeviceChange();
    },
    // The stream dies with no change to the device list.
    end() {
      for (const { track } of world.streams) {
        if (track.stopped || track.dead) continue;
        track.dead = true;
        track.onended?.();
      }
    },
    plug() {
      if (world.default === HEADSET) return;
      world.default = HEADSET;
      onDeviceChange();
    },
    open: () => world.pendingOpens.shift()?.succeed(),
    fail: () => world.pendingOpens.shift()?.fail(),
    press() {
      if (held) return;
      held = true;
      const errorsBefore = world.errors;
      handlers.start();
      recording = world.errors === errorsBefore;
      hear();
    },
    release() {
      if (!held) return;
      held = recording = false;
      handlers.stop();
      hear();
      hear();
      const fallback = tailTimer;
      tailTimer = null;
      fallback?.();
    },
    cancel() {
      if (!held) return;
      held = recording = false;
      handlers.cancel();
    },
  };
  async function run(name) {
    events[name]();
    await settle();
    hear();
    await settle();
  }

  handlers.setDevice(null);
  await settle();
  await run("open");

  // One whole dictation, once every outstanding open has succeeded. Returns the
  // device of the newest audio in the recording, or null if nothing was heard.
  async function dictate() {
    await run("release");
    while (world.pendingOpens.length) await run("open");
    for (const name of ["press", "release"]) await run(name);
    const samples = world.recordings.at(-1) ?? [];
    return samples.length ? Math.round((samples.at(-1) / 0x7fff) * 10) : null;
  }

  const liveStreams = () => world.streams.filter(({ track }) => !track.stopped).length;
  const closedStreams = () => world.streams.length - liveStreams();
  return { world, run, dictate, liveStreams, closedStreams, recording: () => recording };
}

test("after the headphones disconnect, the next press records the built-in microphone", async () => {
  const capture = await launch();
  await capture.run("unplug");
  while (capture.world.pendingOpens.length) await capture.run("open");
  capture.world.recordings.length = 0;
  await capture.run("press");
  await capture.run("release");
  const [samples] = capture.world.recordings;
  // More than the 300 ms lead-in, all of it from the microphone that is left.
  assert.ok(samples.length > 4800, `${samples.length} samples`);
  assert.equal(Math.round((samples.at(-1) / 0x7fff) * 10), BUILT_IN);
});

// Every order of these events up to this length, run on the real capture.js.
const EVENTS = ["unplug", "plug", "end", "open", "fail", "press", "release", "cancel"];
const LENGTH = Number(process.env.CAPTURE_ORDER_LENGTH ?? 4);

test("in every order of events, one microphone is open, none closes mid-recording, and dictation reaches it", async () => {
  for (let index = 0; index < EVENTS.length ** LENGTH; index++) {
    const order = Array.from({ length: LENGTH }, (_, place) => EVENTS[Math.floor(index / EVENTS.length ** place) % EVENTS.length]);
    const capture = await launch();
    for (const name of order) {
      const recording = capture.recording();
      const closed = capture.closedStreams();
      await capture.run(name);
      if (recording && capture.recording()) assert.equal(capture.closedStreams(), closed, `closed mid-recording after ${order}`);
      assert.ok(capture.liveStreams() <= 1, `two microphones open after ${order}`);
    }
    // A failed open may cost one press, which reports it and tries again.
    const errorsBefore = capture.world.errors;
    let heard = await capture.dictate();
    if (capture.world.errors > errorsBefore) heard = await capture.dictate();
    assert.equal(heard, capture.world.default, `wrong or no microphone after ${order}`);
  }
});
