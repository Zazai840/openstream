const test = require("node:test");
const assert = require("node:assert/strict");
const { createRecordingBuffer, encodeWav } = require("./recordingBuffer");

// 1 kHz keeps the arithmetic readable: 1 sample is 1 ms, so a 200 ms tail
// is 200 samples. The ramp makes every sample identifiable by value.
const RATE = 1000;
let next = 0;
function block(length) {
  return Float32Array.from({ length }, () => next++ / 10000);
}
function flatten(chunks) {
  return Float32Array.from(chunks.flatMap((chunk) => Array.from(chunk)));
}
function makeBuffer() {
  next = 0;
  return createRecordingBuffer({ sampleRate: RATE, tailMs: 200 });
}

test("the microphone is open only during a dictation: audio before the press is not kept, the recording starts at the first frame", () => {
  const buffer = makeBuffer();
  for (let index = 0; index < 10; index++) buffer.push(block(128)); // heard while idle
  buffer.start();
  buffer.push(block(128));
  const samples = flatten(buffer.take());
  assert.equal(samples.length, 128);
  assert.equal(samples[0], Math.fround(1280 / 10000));
});

test("after release, recording continues for exactly 200 ms, then completes", () => {
  const buffer = makeBuffer();
  buffer.start();
  buffer.push(block(128));
  buffer.release();
  assert.equal(buffer.isTailComplete(), false);
  buffer.push(block(128)); // 128 of 200 tail samples
  assert.equal(buffer.isTailComplete(), false);
  buffer.push(block(128)); // overshoots to 256; take() trims to 200
  assert.equal(buffer.isTailComplete(), true);
  assert.equal(flatten(buffer.take()).length, 128 + 200);
});

test("audio after a finished recording is ignored until the next press", () => {
  const buffer = makeBuffer();
  buffer.start();
  buffer.release();
  buffer.push(block(200));
  buffer.take();
  buffer.push(block(400));
  buffer.start();
  assert.equal(flatten(buffer.take()).length, 0);
});

test("#134: discard drops the audio and returns to idle", () => {
  const buffer = makeBuffer();
  buffer.start();
  buffer.push(block(128));
  buffer.discard();
  assert.equal(buffer.state, "idle");
  assert.equal(flatten(buffer.take()).length, 0);
});

test("encodeWav writes a 16 kHz mono 16-bit PCM header sized to the samples", () => {
  const wav = encodeWav([Float32Array.of(0, 1, -1)], 16000);
  const view = new DataView(wav);
  assert.equal(wav.byteLength, 44 + 6);
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), 6);
  assert.deepEqual([view.getInt16(44, true), view.getInt16(46, true), view.getInt16(48, true)], [0, 32767, -32768]);
});
