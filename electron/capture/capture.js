// Runs in the hidden capture renderer. The microphone is open only while a
// dictation is in progress: a press opens it, and the recording closes it
// after the tail, on cancel and on error. Idle, nothing holds the microphone,
// so macOS shows no microphone indicator.
// recordingBuffer.js (loaded first) owns the tail and WAV encoding.
const { SAMPLE_RATE, TAIL_MS, createRecordingBuffer, encodeWav } = window.recordingBuffer;
const CHANNELS = 1;
// The sound level is sent about every 2048 samples, as the old
// ScriptProcessor did; a 128-sample block would flood the IPC channel.
const SOUND_LEVEL_SAMPLES = 2048;
// If the audio stops flowing mid-tail (device unplugged), finish anyway.
const TAIL_FALLBACK_MS = TAIL_MS + 250;

let audioContext = null;
let workletNode = null;
let activeStream = null;
const recording = createRecordingBuffer();
let tailTimer = null;
let pendingTiming = null;
let levelSumOfSquares = 0;
let levelSamples = 0;
// Opens and closes run one at a time, in order: a press right after a release
// must not open a second graph before the first one is closed.
let graph = Promise.resolve();
// Bumped on every press and every close; an open that finds it changed is for
// a recording that no longer exists and discards what it opened.
let session = 0;
let micLiveSent = false;

// #137: the configured input device id; null means the OS default input.
// undefined until main's first push; main arms the hotkey on that first push.
let wantedDeviceId = undefined;

const RAW_AUDIO = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

async function openStream(deviceId) {
  // Chromium's call processing (automatic gain, noise suppression, echo
  // cancellation) is on by default and made the transcription model skip
  // stretches of speech; dictation wants the raw microphone.
  const constraints = { channelCount: CHANNELS, ...RAW_AUDIO };
  if (deviceId) constraints.deviceId = { exact: deviceId };
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: constraints });
  } catch (error) {
    if (!deviceId) throw error;
    // #137: the selected device may be gone - unplugged, disconnected - so
    // fall back to the system default rather than leaving every future
    // dictation broken until the user notices and reopens Settings.
    console.error(`[capture] selected microphone unavailable (${error}), falling back to the system default`);
    return navigator.mediaDevices.getUserMedia({ audio: { channelCount: CHANNELS, ...RAW_AUDIO } });
  }
}

async function openCapture(id) {
  const stream = await openStream(wantedDeviceId);
  if (id !== session) {
    for (const track of stream.getTracks()) track.stop();
    return;
  }
  activeStream = stream;
  for (const track of stream.getTracks()) track.onended = () => reopenCapture(id);
  audioContext = new AudioContext({ sampleRate: SAMPLE_RATE });
  if (audioContext.sampleRate !== SAMPLE_RATE) {
    throw new Error(`Microphone sample rate is ${audioContext.sampleRate} Hz, expected ${SAMPLE_RATE} Hz`);
  }
  const source = audioContext.createMediaStreamSource(stream);
  await audioContext.audioWorklet.addModule("captureWorklet.js");
  // No outputs: the node is only a tap on the microphone, so nothing is
  // routed to the speakers.
  workletNode = new AudioWorkletNode(audioContext, "capture-processor", {
    numberOfInputs: 1,
    numberOfOutputs: 0,
    channelCount: CHANNELS,
    channelCountMode: "explicit",
  });
  workletNode.port.onmessage = (event) => onBlock(event.data);
  source.connect(workletNode);
}

async function teardownCapture() {
  if (workletNode) {
    workletNode.port.onmessage = null;
    workletNode.disconnect();
    workletNode = null;
  }
  if (activeStream) {
    for (const track of activeStream.getTracks()) track.stop();
    activeStream = null;
  }
  if (audioContext) {
    const closing = audioContext.close();
    audioContext = null;
    await closing;
  }
}

// Runs a graph step in order; a failed open ends the recording that wanted it.
function enqueue(step, id) {
  graph = graph.then(step).catch((error) => {
    if (id !== session) return;
    session++;
    clearTailTimer();
    pendingTiming = null;
    recording.discard();
    resetLevel();
    window.capture.sendSoundLevel(0);
    window.capture.sendError(String(error), true);
    return teardownCapture();
  });
}

function closeCapture() {
  session++;
  enqueue(teardownCapture, session);
}

// The microphone vanished or changed mid-recording: rebuild the graph and keep
// the audio collected so far. Idle, there is nothing to rebuild.
function reopenCapture(id) {
  if (id !== session || recording.state === "idle") return;
  enqueue(async () => {
    if (id !== session) return;
    await teardownCapture();
    await openCapture(id);
  }, id);
}

// A stream stays bound to the device it opened on. When that device goes away
// (headphones disconnect) it delivers nothing and does not move to the new
// default by itself.
navigator.mediaDevices.addEventListener("devicechange", () => reopenCapture(session));

// #137: main pushes the configured device once at startup and again on
// every settings change. The first push is what tells main this window is
// ready; no microphone is opened for it.
window.capture.onSetDevice((deviceId) => {
  const first = wantedDeviceId === undefined;
  wantedDeviceId = deviceId || null;
  if (first) window.capture.sendReady();
});

function onBlock(samples) {
  const wasRecording = recording.state !== "idle";
  recording.push(samples);
  if (wasRecording) {
    if (!micLiveSent) {
      micLiveSent = true;
      window.capture.sendMicLive();
      // The tail counts audio frames, so its fallback timer only matters once
      // frames have flowed; a release before the microphone opened waits here.
      if (recording.state === "tail") tailTimer = setTimeout(finishRecording, TAIL_FALLBACK_MS);
    }
    levelSumOfSquares += samples.reduce((sum, sample) => sum + sample * sample, 0);
    levelSamples += samples.length;
    if (levelSamples >= SOUND_LEVEL_SAMPLES) {
      window.capture.sendSoundLevel(Math.sqrt(levelSumOfSquares / levelSamples));
      levelSumOfSquares = 0;
      levelSamples = 0;
    }
  }
  if (recording.isTailComplete()) finishRecording();
}

function resetLevel() {
  levelSumOfSquares = 0;
  levelSamples = 0;
}

function clearTailTimer() {
  if (tailTimer) {
    clearTimeout(tailTimer);
    tailTimer = null;
  }
}

function finishRecording() {
  clearTailTimer();
  const timing = pendingTiming;
  pendingTiming = null;
  const wav = encodeWav(recording.take());
  resetLevel();
  window.capture.sendSoundLevel(0);
  window.capture.sendRecording(wav, timing);
  closeCapture();
}

window.capture.onStart(() => {
  // A new press inside the previous recording's tail: deliver that one now
  // rather than dropping or merging it.
  if (recording.state === "tail") finishRecording();
  resetLevel();
  micLiveSent = false;
  recording.start();
  const id = ++session;
  // The graph is built from the press; frames count from the first one that
  // arrives, so nothing is lost to the open, only delayed.
  enqueue(async () => {
    await teardownCapture();
    await openCapture(id);
  }, id);
});

window.capture.onStop((timing) => {
  if (recording.state !== "recording") return;
  pendingTiming = timing;
  recording.release();
  if (micLiveSent) tailTimer = setTimeout(finishRecording, TAIL_FALLBACK_MS);
});

// #134: stop recording and throw the audio away - no WAV, no
// recording-complete, so the pipeline never sees it.
window.capture.onCancel(() => {
  clearTailTimer();
  pendingTiming = null;
  recording.discard();
  resetLevel();
  window.capture.sendSoundLevel(0);
  closeCapture();
});
