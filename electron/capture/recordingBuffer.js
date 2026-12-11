// Pure recording state for the hidden capture renderer, kept free of the DOM
// and Web Audio so node:test can run it. The microphone is open only while a
// dictation is in progress, so nothing exists from before the key press:
// frames are kept from start() onward, and a stop keeps collecting for
// TAIL_MS because the final syllable is still in transit when the key is
// released (Chromium delivers audio in blocks, and the speaker is still
// finishing the word).
(function (root) {
  const SAMPLE_RATE = 16000;
  const TAIL_MS = 200;
  const BITS_PER_SAMPLE = 16;
  const CHANNELS = 1;

  function msToSamples(ms, sampleRate) {
    return Math.round((ms / 1000) * sampleRate);
  }

  function totalLength(chunks) {
    return chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  }

  function createRecordingBuffer({ sampleRate = SAMPLE_RATE, tailMs = TAIL_MS } = {}) {
    const tailSamples = msToSamples(tailMs, sampleRate);

    // "idle" ignores audio, "recording" is between press and release, "tail"
    // is between release and the last tail sample arriving.
    let state = "idle";
    let recorded = [];
    let tailRemaining = 0;

    function push(samples) {
      if (state === "idle") return;
      recorded.push(samples);
      if (state === "tail") tailRemaining -= samples.length;
    }

    function start() {
      recorded = [];
      tailRemaining = 0;
      state = "recording";
    }

    function release() {
      if (state !== "recording") return;
      state = "tail";
      tailRemaining = tailSamples;
    }

    function isTailComplete() {
      return state === "tail" && tailRemaining <= 0;
    }

    // Hands over the finished recording, trimmed so the tail is exactly
    // tailMs even when the last block overshoots it.
    function take() {
      let chunks = recorded;
      if (state === "tail" && tailRemaining < 0 && chunks.length > 0) {
        const last = chunks[chunks.length - 1];
        const keep = last.length + tailRemaining;
        chunks = chunks.slice(0, -1);
        if (keep > 0) chunks.push(last.slice(0, keep));
      }
      recorded = [];
      tailRemaining = 0;
      state = "idle";
      return chunks;
    }

    function discard() {
      recorded = [];
      tailRemaining = 0;
      state = "idle";
    }

    return {
      push,
      start,
      release,
      isTailComplete,
      take,
      discard,
      get state() {
        return state;
      },
    };
  }

  function writeAscii(view, offset, value) {
    for (let index = 0; index < value.length; index++) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  }

  function encodeWav(recordedChunks, sampleRate = SAMPLE_RATE) {
    const dataSize = totalLength(recordedChunks) * (BITS_PER_SAMPLE / 8);
    const wav = new ArrayBuffer(44 + dataSize);
    const view = new DataView(wav);

    writeAscii(view, 0, "RIFF");
    view.setUint32(4, 36 + dataSize, true);
    writeAscii(view, 8, "WAVE");
    writeAscii(view, 12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, CHANNELS, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * CHANNELS * (BITS_PER_SAMPLE / 8), true);
    view.setUint16(32, CHANNELS * (BITS_PER_SAMPLE / 8), true);
    view.setUint16(34, BITS_PER_SAMPLE, true);
    writeAscii(view, 36, "data");
    view.setUint32(40, dataSize, true);

    let offset = 44;
    for (const chunk of recordedChunks) {
      for (const sample of chunk) {
        const clamped = Math.max(-1, Math.min(1, sample));
        view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
        offset += 2;
      }
    }
    return wav;
  }

  const api = { SAMPLE_RATE, TAIL_MS, createRecordingBuffer, encodeWav };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.recordingBuffer = api;
})(typeof window !== "undefined" ? window : globalThis);
