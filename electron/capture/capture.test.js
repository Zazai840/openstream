// Intent: the captain's words "I only want it to use my microphone once the
// hotkey is pressed down" (the microphone is open only while a dictation is in
// progress), and the earlier report "there is currently no transcription taking
// place" (a stream stayed bound to headphones that had disconnected).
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
  const world = { default: HEADSET, pendingOpens: [], streams: [], nodes: [], recordings: [], errors: 0, live: 0, ready: 0 };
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
        sendReady: () => world.ready++,
        sendMicLive: () => world.live++,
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
      handlers.start();
    },
    release() {
      if (!held) return;
      held = false;
      handlers.stop();
      hear();
      hear();
      const fallback = tailTimer;
      tailTimer = null;
      fallback?.();
    },
    // A release that waits for nothing: the tail's fallback timer never fires.
    releaseWithoutTimer() {
      if (!held) return;
      held = false;
      handlers.stop();
    },
    cancel() {
      if (!held) return;
      held = false;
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

  // Lets every outstanding open finish and the tail run out.
  async function drain() {
    while (world.pendingOpens.length) await run("open");
    for (let round = 0; round < 3; round++) {
      hear();
      await settle();
    }
    const fallback = tailTimer;
    tailTimer = null;
    fallback?.();
    await settle();
  }

  // One whole dictation from whatever state the events left. Returns the
  // device of the newest audio in the recording, or null if nothing was heard.
  async function dictate() {
    await run("release");
    await drain();
    world.recordings.length = 0;
    await run("press");
    await drain();
    await run("release");
    await drain();
    const samples = world.recordings.at(-1) ?? [];
    return samples.length ? Math.round((samples.at(-1) / 0x7fff) * 10) : null;
  }

  const liveStreams = () => world.streams.filter(({ track }) => !track.stopped).length;
  return { world, run, dictate, drain, liveStreams };
}

test("idle, the microphone is never opened, and the hotkey can arm anyway", async () => {
  const capture = await launch();
  await capture.drain();
  assert.equal(capture.world.streams.length, 0);
  assert.equal(capture.world.pendingOpens.length, 0);
  assert.equal(capture.world.ready, 1);
});

test("a device change or unplug with no key held opens nothing", async () => {
  const capture = await launch();
  await capture.run("unplug");
  await capture.run("plug");
  await capture.run("end");
  assert.equal(capture.world.pendingOpens.length, 0);
  assert.equal(capture.world.streams.length, 0);
});

test("a press opens the microphone, records from its first frame, and closes it after the tail", async () => {
  const capture = await launch();
  await capture.run("press");
  assert.equal(capture.world.pendingOpens.length, 1);
  assert.equal(capture.world.live, 0, "not live before any audio arrives");
  await capture.run("open");
  assert.equal(capture.world.live, 1, "live on the first frame");
  assert.equal(capture.liveStreams(), 1);
  await capture.run("release");
  await capture.drain();
  const [samples] = capture.world.recordings;
  // Nothing from before the press: the first 100 ms block, then a 200 ms tail.
  assert.equal(samples.length, 1600 + 3200);
  assert.equal(capture.liveStreams(), 0);
});

test("releasing before any sound arrives ends at once with an empty recording, and the late-opening microphone is closed", async () => {
  const capture = await launch();
  await capture.run("press");
  await capture.run("releaseWithoutTimer");
  assert.equal(capture.world.recordings.length, 1);
  assert.equal(capture.world.recordings[0].length, 0);
  await capture.run("open");
  await capture.drain();
  assert.equal(capture.world.live, 0, "no start sound for a press already released");
  assert.equal(capture.world.recordings.length, 1);
  assert.equal(capture.liveStreams(), 0);
});

test("cancel closes the microphone and delivers nothing", async () => {
  const capture = await launch();
  await capture.run("press");
  await capture.run("open");
  await capture.run("cancel");
  await capture.drain();
  assert.equal(capture.liveStreams(), 0);
  assert.equal(capture.world.recordings.length, 0);
});

test("a microphone that fails to open reports an error and leaves nothing open", async () => {
  const capture = await launch();
  await capture.run("press");
  await capture.run("fail");
  await capture.drain();
  assert.equal(capture.world.errors, 1);
  assert.equal(capture.liveStreams(), 0);
  assert.equal(capture.world.recordings.length, 0);
});

test("headphones disconnecting mid-recording reopens the microphone that is left and keeps recording", async () => {
  const capture = await launch();
  await capture.run("press");
  await capture.run("open");
  await capture.run("unplug");
  await capture.drain();
  assert.equal(capture.liveStreams(), 1);
  await capture.run("release");
  await capture.drain();
  const [samples] = capture.world.recordings;
  assert.equal(Math.round((samples.at(-1) / 0x7fff) * 10), BUILT_IN);
  assert.equal(capture.liveStreams(), 0);
});

// Every order of these events up to this length, run on the real capture.js.
const EVENTS = ["unplug", "plug", "end", "open", "fail", "press", "release", "cancel"];
const LENGTH = Number(process.env.CAPTURE_ORDER_LENGTH ?? 4);

test("in every order of events, at most one microphone is open, none stays open once idle, and dictation reaches the current one", async () => {
  for (let index = 0; index < EVENTS.length ** LENGTH; index++) {
    const order = Array.from({ length: LENGTH }, (_, place) => EVENTS[Math.floor(index / EVENTS.length ** place) % EVENTS.length]);
    const capture = await launch();
    for (const name of order) {
      await capture.run(name);
      assert.ok(capture.liveStreams() <= 1, `two microphones open after ${order}`);
    }
    // A failed open costs that press its recording, with an error reported.
    const errorsBefore = capture.world.errors;
    let heard = await capture.dictate();
    if (capture.world.errors > errorsBefore) heard = await capture.dictate();
    assert.equal(heard, capture.world.default, `wrong or no microphone after ${order}`);
    assert.equal(capture.liveStreams(), 0, `microphone left open after ${order}`);
  }
});
