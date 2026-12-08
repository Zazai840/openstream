// Runs in the permanently hidden capture renderer. The microphone and audio
// graph stay alive between dictations; start and stop only control which input
// frames belong to the current complete recording.
// recordingBuffer.js (loaded first) owns the lead-in, tail and WAV encoding.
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
let capturePromise = null;
const recording = createRecordingBuffer();
let tailTimer = null;
let pendingTiming = null;
let levelSumOfSquares = 0;
let levelSamples = 0;

// #137: the configured input device id; null means the OS default input.
// undefined until main's first push, which is what opens the microphone.
let wantedDeviceId = undefined;
// Reopens run one at a time: one device unplug fires several events, and two
// overlapping opens would leave two graphs feeding the same recording.
let reopening = Promise.resolve();
// A reopen requested mid-recording waits - tearing down the audio graph while
// chunks are still being collected would corrupt the in-progress recording.
let reopenWanted = false;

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

async function prepareCapture(deviceId) {
  capturePromise = (async () => {
    const stream = await openStream(deviceId);
    activeStream = stream;
    for (const track of stream.getTracks()) track.onended = reopenCapture;
    audioContext = new AudioContext({ sampleRate: SAMPLE_RATE });
    if (audioContext.sampleRate !== SAMPLE_RATE) {
      const actualSampleRate = audioContext.sampleRate;
      for (const track of stream.getTracks()) track.stop();
      await audioContext.close();
      audioContext = null;
      activeStream = null;
      throw new Error(`Microphone sample rate is ${actualSampleRate} Hz, expected ${SAMPLE_RATE} Hz`);
    }
    const source = audioContext.createMediaStreamSource(stream);

    try {
      await audioContext.audioWorklet.addModule("captureWorklet.js");
    } catch (error) {
      for (const track of stream.getTracks()) track.stop();
      activeStream = null;
      await audioContext.close();
      audioContext = null;
      throw error;
    }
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
  })();

  try {
    await capturePromise;
    window.capture.sendReady();
  } catch (error) {
    capturePromise = null;
    window.capture.sendError(String(error));
  }
}

// Tear the graph down so reopenCapture can rebuild it. Never started while a
// recording or its tail is in progress.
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
    await audioContext.close();
    audioContext = null;
  }
  capturePromise = null;
}

function reopenCapture() {
  if (wantedDeviceId === undefined) return;
  reopening = reopening.then(async () => {
    // Checked when its turn comes: a press can land while it waits in line.
    reopenWanted = recording.state !== "idle";
    if (reopenWanted) return;
    await teardownCapture();
    await prepareCapture(wantedDeviceId);
  });
}

// A stream stays bound to the device it opened on. When that device goes away
// (headphones disconnect) it delivers nothing and does not move to the new
// default by itself.
navigator.mediaDevices.addEventListener("devicechange", reopenCapture);

// #137: main pushes the configured device once at startup and again on
// every settings change (not only a microphone change - the renderer just
// no-ops when the id is unchanged).
window.capture.onSetDevice((deviceId) => {
  const normalized = deviceId || null;
  if (normalized === wantedDeviceId) return;
  wantedDeviceId = normalized;
  reopenCapture();
});

function onBlock(samples) {
  const wasRecording = recording.state !== "idle";
  recording.push(samples);
  if (wasRecording) {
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
  if (reopenWanted) reopenCapture();
}

window.capture.onStart(() => {
  // A press while the stream is reopening records as soon as it is open.
  if (!capturePromise) {
    window.capture.sendError("Microphone capture is not ready", true);
    // A failed reopen would otherwise stay failed until the next device event.
    reopenCapture();
    return;
  }
  // A new press inside the previous recording's tail: deliver that one now
  // rather than dropping or merging it.
  if (recording.state === "tail") finishRecording();
  resetLevel();
  recording.start();
});

window.capture.onStop((timing) => {
  if (recording.state !== "recording") return;
  pendingTiming = timing;
  recording.release();
  tailTimer = setTimeout(finishRecording, TAIL_FALLBACK_MS);
});

// #134: stop recording and throw the audio away - no WAV, no
// recording-complete, so the pipeline never sees it.
window.capture.onCancel(() => {
  clearTailTimer();
  pendingTiming = null;
  recording.discard();
  resetLevel();
  window.capture.sendSoundLevel(0);
  if (reopenWanted) reopenCapture();
});
