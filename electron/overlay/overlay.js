const overlay = document.querySelector(".overlay");
const recordingStrip = document.querySelector("[data-recording]");
const status = document.querySelector("[data-status]");
const bars = Array.from(document.querySelectorAll("[data-bar]"));
const heldText = document.querySelector("[data-held-text]");
const timer = document.querySelector("[data-timer]");
const landedText = document.querySelector("[data-landed-text]");
const dismissButton = document.querySelector("[data-dismiss]");
const cancelButton = document.querySelector("[data-cancel]");
const { stepSpring } = window.openstreamSpring;

// The bars never drop to a flat line: while the mic is quiet they ride a
// slow ripple instead. `idleLevel()` is that ripple for the newest bar;
// the history shift below carries it across the row so it visibly
// travels, the same as real speech does.
const IDLE_LEVEL = 0.32;
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

function idleLevel() {
  if (reduceMotion.matches) return IDLE_LEVEL;
  return IDLE_LEVEL + 0.2 * Math.abs(Math.sin(Date.now() / 220));
}

// Each bar reads a slightly older point in the same real sound-level
// signal, so the wave visibly travels across the bars as you speak rather
// than every bar moving in lockstep - no decorative randomness, just a few
// samples of delay across a real, short history of the actual mic input.
const levelHistory = new Array(bars.length).fill(IDLE_LEVEL);

// Chosen in the OPEN-31 plan: lively bars (overshoot slightly) and a subtle
// swell. The native material cannot scale, so the swell scales the pill's
// contents; 2x makes 3.5% visible on a 20px bar.
const BAR_SPRING = { response: 0.14, damping: 0.62 };
const SWELL_SPRING = { response: 0.25, damping: 0.75 };
const SWELL_AMOUNT = 0.035 * 2;
const barSprings = bars.map(() => ({ x: IDLE_LEVEL, v: 0 }));
const swell = { x: 0, v: 0 };
let voiceLevel = 0;
let lastFrame = 0;
let frameRequest = 0;

function animating() {
  const state = document.body.dataset.state;
  return state === "recording" || state === "transcribing";
}

function frame(now) {
  frameRequest = 0;
  const dt = Math.min(0.05, (now - lastFrame) / 1000 || 0);
  lastFrame = now;
  bars.forEach((bar, i) => {
    const target = Math.max(0.08, levelHistory[i]);
    if (reduceMotion.matches) {
      barSprings[i].x = target;
      barSprings[i].v = 0;
    } else {
      stepSpring(barSprings[i], target, dt, BAR_SPRING);
    }
    bar.style.transform = `scaleY(${Math.max(0.08, barSprings[i].x).toFixed(3)})`;
  });
  const swellTarget = reduceMotion.matches ? 0 : SWELL_AMOUNT * voiceLevel;
  stepSpring(swell, swellTarget, dt, SWELL_SPRING);
  recordingStrip.style.setProperty("--swell", (1 + swell.x).toFixed(4));
  overlay.style.setProperty("--lvl", voiceLevel.toFixed(3));
  voiceLevel *= 0.9;
  if (animating()) frameRequest = requestAnimationFrame(frame);
}

function startFrames() {
  if (!frameRequest) {
    lastFrame = performance.now();
    frameRequest = requestAnimationFrame(frame);
  }
}

function setBars(levels) {
  levels.forEach((level, i) => {
    barSprings[i].x = level;
    barSprings[i].v = 0;
    bars[i].style.transform = `scaleY(${level})`;
  });
}

const STATUS_TEXT = { recording: "Listening", transcribing: "Writing…", editing: "Editing" };

// The running time of a recording, as m:ss.
const TIMER_TICK_MS = 250;
let recordingStartedAt = 0;
let timerInterval = null;

function showElapsed() {
  const seconds = Math.floor((Date.now() - recordingStartedAt) / 1000);
  timer.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function stopTimer() {
  clearInterval(timerInterval);
  timerInterval = null;
}

function stopLeaving() {
  overlay.classList.remove("is-leaving", "is-hovered");
}

window.openstreamOverlay.onStateChange((state) => {
  stopLeaving();
  document.body.dataset.state = state;
  // A voice-edit message (edit-message) sets its own status text; don't
  // stamp over it here.
  if (state !== "edit-message") {
    status.textContent = STATUS_TEXT[state] ?? "Idle";
  }
  stopTimer();
  if (state === "recording") {
    levelHistory.fill(IDLE_LEVEL);
    setBars(levelHistory);
    recordingStartedAt = Date.now();
    showElapsed();
    timerInterval = setInterval(showElapsed, TIMER_TICK_MS);
  }
  if (state === "transcribing") {
    levelHistory.fill(IDLE_LEVEL);
    voiceLevel = 0;
  }
  if (animating()) startFrames();
});

// A call was detected (prompt) or is being recorded (recording). Both show
// one line and the buttons that belong to it; main sizes and shows the window.
const callText = document.querySelector("[data-call-text]");
window.openstreamOverlay.onCallPill(({ mode, name, micOnly }) => {
  stopLeaving();
  document.body.dataset.state = `call-${mode}`;
  callText.textContent =
    mode === "prompt"
      ? `Transcribe this call? (${name})`
      : micOnly
        ? `Recording your side only · ${name}`
        : `Recording call · ${name}`;
});
document.querySelectorAll("[data-call-action]").forEach((button) => {
  button.addEventListener("click", () => window.openstreamOverlay.callPillAction(button.dataset.callAction));
});

window.openstreamOverlay.onLeaving(() => {
  overlay.classList.add("is-leaving");
});

// #17: a brief message after a voice edit that wasn't applied - an
// unrecognised command, or a selection that didn't fit the command.
window.openstreamOverlay.onVoiceEditMessage((text) => {
  stopLeaving();
  status.textContent = text;
  document.body.dataset.state = "edit-message";
});

window.openstreamOverlay.onSoundLevel((level) => {
  // Typical speech RMS is well below 1 - expand it for a readable waveform
  // while retaining the normalized capture value on the IPC boundary.
  // Below the idle ripple, show the ripple instead of a flat floor.
  const speech = Math.min(1, level * 5);
  const visibleLevel = Math.max(idleLevel(), speech);
  levelHistory.push(visibleLevel);
  levelHistory.shift();
  voiceLevel = Math.max(voiceLevel, speech);
});

// The text landed: say how much, and where.
window.openstreamOverlay.onLanded(({ words, app }) => {
  stopLeaving();
  stopTimer();
  landedText.textContent = `${words} ${words === 1 ? "word" : "words"}${app ? ` in ${app}` : ""}`;
  document.body.dataset.state = "landed";
});

window.openstreamOverlay.onHeldResult((text) => {
  stopLeaving();
  stopTimer();
  heldText.textContent = text;
  document.body.dataset.state = "held";
});

dismissButton.addEventListener("click", () => {
  window.openstreamOverlay.dismissHeldResult();
});

// The window ignores clicks except over the cross, and main tells us where
// the pointer is (CSS :hover is unreliable while the window ignores the mouse).
window.openstreamOverlay.onHover((over) => overlay.classList.toggle("is-hovered", over));
cancelButton.addEventListener("click", () => window.openstreamOverlay.cancelDictation());
