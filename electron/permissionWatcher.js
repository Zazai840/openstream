// Polls the permission verdict so a grant made in System Settings shows up
// by itself. Fast while something required is missing, slow once everything
// is granted (still enough to notice a revoke). Calls onChange only when a
// grant's state differs from the previous reading, with the keys that just
// became granted.
const FAST_INTERVAL_MS = 1000;
const SLOW_INTERVAL_MS = 10_000;

function createPermissionWatcher({
  check,
  onChange,
  fastMs = FAST_INTERVAL_MS,
  slowMs = SLOW_INTERVAL_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  let timer = null;
  let running = false;
  let last = null;
  let reading = null;

  async function readOnce() {
    // One reading at a time: a slow probe must not stack up behind the timer.
    if (reading) return reading;
    reading = (async () => {
      const verdict = await check();
      const previous = last;
      last = verdict;
      const newlyGranted = previous
        ? Object.keys(verdict.grants).filter((key) => previous.grants[key] !== "granted" && verdict.grants[key] === "granted")
        : [];
      const changed = !previous || JSON.stringify(previous.grants) !== JSON.stringify(verdict.grants);
      if (changed) onChange(verdict, { newlyGranted, first: previous === null });
      return verdict;
    })().finally(() => {
      reading = null;
    });
    return reading;
  }

  function schedule(delay) {
    if (!running) return;
    timer = setTimer(async () => {
      timer = null;
      let verdict = null;
      try {
        verdict = await readOnce();
      } catch (error) {
        console.error("[permissions] watch failed:", error);
      }
      schedule(verdict && verdict.ok ? slowMs : fastMs);
    }, delay);
  }

  return {
    start() {
      if (running) return;
      running = true;
      schedule(0);
    },
    stop() {
      running = false;
      if (timer) clearTimer(timer);
      timer = null;
    },
    // An immediate reading, e.g. when the window regains focus after the user
    // was in System Settings; the timer carries on regardless.
    pollNow: readOnce,
    latest: () => last,
  };
}

module.exports = { createPermissionWatcher };
