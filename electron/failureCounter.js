// ADR-0006: the one thing OpenStream sends about how it is used - one fixed
// code word for a press that ended without text, and only after a yes.
const COUNT_URL = "https://openstream-zazai.goatcounter.com/count";

const FAILURE_CODES = Object.freeze([
  "held-switch",
  "held-field",
  "held-paste",
  "model-timeout",
  "model-busy",
  "model-error",
  "no-speech",
  "no-audio",
  "mic-error",
  "cancelled",
  "app-error",
]);

// Fixed headers, so Chromium's own User-Agent and the Mac's language are not
// sent. GoatCounter drops a User-Agent without a space and a slash as a bot.
const REQUEST = Object.freeze({
  cache: "no-store",
  credentials: "omit",
  headers: Object.freeze({ "User-Agent": "OpenStream/1 (counter)", "Accept-Language": "en" }),
});
const TIMEOUT_MS = 10_000;

// Reads the reason only to pick a word; none of it is ever sent. The held
// reasons come from dictationCoordinator.js and InjectionEngine.swift.
function failureCodeFor(result) {
  const reason = String(result?.reason ?? "");
  switch (result?.status) {
    case "delivered":
      return null;
    case "held":
      if (/^the (frontmost app changed|front app kept changing)/.test(reason)) return "held-switch";
      if (/^(couldn't read the focused field|the frontmost app never said what was focused)/.test(reason)) {
        return "held-field";
      }
      return "held-paste";
    case "failed":
      if (result.stage !== "transcription") return "app-error";
      if (reason.includes("busy transcribing a file")) return "model-busy";
      if (reason.includes("request timed out")) return "model-timeout";
      return "model-error";
    case "no-speech":
      return "no-speech";
    case "empty":
      return "no-audio";
    default:
      return "app-error";
  }
}

// Fire and forget: never awaited by dictation, never queued or retried.
// ns=true asks GoatCounter not to group sends into a visit: grouped, one
// person's repeats of a code within 8 hours count once.
// `press` is the caller's object for one key press. It is counted once, however
// many ways that press then fails (a microphone error followed by Escape).
function createFailureCounter({ isEnabled, fetch, onDiagnostic = () => {} }) {
  const counted = new WeakSet();

  function count(code, press) {
    if (isEnabled() !== true || !FAILURE_CODES.includes(code) || counted.has(press)) return;
    counted.add(press);
    const dropped = (error) => onDiagnostic(`not counted: ${error.message}`);
    try {
      fetch(`${COUNT_URL}?p=/failed/${code}&e=true&ns=true`, { ...REQUEST, signal: AbortSignal.timeout(TIMEOUT_MS) }).then(
        (response) => {
          if (!response.ok) dropped(new Error(`HTTP ${response.status}`));
        },
        dropped,
      );
    } catch (error) {
      dropped(error);
    }
  }

  function countResult(result, press) {
    const code = failureCodeFor(result);
    if (code) count(code, press);
  }

  return { count, countResult };
}

module.exports = { createFailureCounter, failureCodeFor, FAILURE_CODES, COUNT_URL };
