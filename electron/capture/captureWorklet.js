// Runs on the audio rendering thread. Posts each 128-frame input block to
// capture.js, replacing the 2048-frame ScriptProcessorNode (deprecated, runs
// on the main thread, and held up to 128 ms of audio back per callback).
class CaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) this.port.postMessage(new Float32Array(channel));
    return true;
  }
}

registerProcessor("capture-processor", CaptureProcessor);
