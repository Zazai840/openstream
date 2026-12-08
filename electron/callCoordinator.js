// What happens when the call helper reports a call: ask, record, stop.
// States: idle -> prompting (pill asks Transcribe / Not now) -> recording
// (pill shows Stop) -> idle. Nothing is recorded before Transcribe is pressed.
//
// The pill is the dictation overlay window, so a dictation in progress wins
// it: a prompt waits (and a recording pill comes back) once it is idle.
function createCallCoordinator({
  helper,
  ui,
  isDetectionEnabled,
  isOverlayBusy,
  newRecordingDir,
  writeMetadata,
  onRecorded,
  now = Date.now,
}) {
  let state = "idle";
  let call = null; // { bundleId, name } of the call being asked about or recorded
  let declinedBundleId = null; // asked and refused during the call that is still going
  let waiting = null; // a detected call whose prompt is waiting for the overlay
  let startedAt = null;
  let micOnly = false;

  function showCurrent() {
    if (state === "prompting") ui.showPrompt({ name: call.name });
    else if (state === "recording") ui.showRecording({ name: call.name, micOnly });
  }

  function offer(detected) {
    call = detected;
    state = "prompting";
    showCurrent();
  }

  function onCallStarted(detected) {
    if (!isDetectionEnabled() || state !== "idle" || declinedBundleId === detected.bundleId) return;
    if (isOverlayBusy()) {
      waiting = detected;
      return;
    }
    offer(detected);
  }

  function onCallEnded() {
    declinedBundleId = null;
    waiting = null;
    // A recording ends itself: the helper reports recording-stopped.
    if (state === "prompting") {
      state = "idle";
      call = null;
      ui.hide();
    }
  }

  function decline() {
    if (state !== "prompting") return;
    declinedBundleId = call.bundleId;
    state = "idle";
    call = null;
    ui.hide();
  }

  async function accept() {
    if (state !== "prompting") return;
    const recording = call;
    state = "recording";
    startedAt = now();
    micOnly = false;
    showCurrent();
    const dir = newRecordingDir(startedAt);
    try {
      const result = await helper.startRecording({ dir, bundleId: recording.bundleId });
      micOnly = !result.appTrack;
      if (state === "recording") showCurrent();
    } catch (error) {
      state = "idle";
      call = null;
      // A request that timed out may still finish starting in the helper, so
      // it is told to stop: nothing may record without a pill to stop it.
      helper.stopRecording().catch(() => {});
      ui.showMessage("Couldn't start recording the call");
      console.error("[calls] could not start recording:", error.message);
    }
  }

  async function stop() {
    if (state !== "recording") return;
    try {
      await helper.stopRecording();
    } catch (error) {
      console.error("[calls] stop failed:", error.message);
    }
  }

  function onRecordingStopped(result) {
    if (state !== "recording") return;
    const record = {
      bundleId: call.bundleId,
      appName: call.name,
      startedAt,
      endedAt: now(),
      endedBy: result.reason,
      micPath: result.micPath,
      appPath: result.appPath,
      micSeconds: result.micSeconds,
      appSeconds: result.appSeconds,
    };
    state = "idle";
    call = null;
    ui.showMessage("Call recording saved");
    try {
      writeMetadata(record);
    } catch (error) {
      console.error("[calls] could not write call.json:", error.message);
    }
    onRecorded(record);
  }

  // The dictation overlay is about to take the pill. A prompt that loses it
  // waits for its turn; a recording keeps going and gets the pill back.
  function overlayTaken() {
    if (state === "prompting") {
      waiting = call;
      state = "idle";
      call = null;
    }
  }

  // The dictation overlay is free again. Returns true when the coordinator
  // put its pill back, so the caller should not fade the overlay out.
  function overlayFree() {
    if (state === "idle" && waiting && isDetectionEnabled()) {
      const detected = waiting;
      waiting = null;
      offer(detected);
    } else if (state === "recording") {
      showCurrent();
    }
    return state !== "idle";
  }

  // The setting was switched off: close an open question, leave a recording.
  function detectionDisabled() {
    waiting = null;
    if (state === "prompting") {
      state = "idle";
      call = null;
      ui.hide();
    }
  }

  return {
    onCallStarted,
    onCallEnded,
    onRecordingStopped,
    accept,
    decline,
    stop,
    overlayTaken,
    overlayFree,
    detectionDisabled,
    isShowingPill: () => state !== "idle",
    isRecording: () => state === "recording",
  };
}

module.exports = { createCallCoordinator };
