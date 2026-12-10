// Polls the permission verdict so a grant made in System Settings shows up
// by itself. Fast while wantsFast(verdict) says someone is waiting on a grant,
// slow otherwise (still enough to notice a revoke), and stops altogether while
// isIdle(verdict) says nobody is looking; wake() resumes it. Calls onChange only when a
// grant's state differs from the previous reading, with the keys that just
// became granted.
const FAST_INTERVAL_MS = 1000;
const SLOW_INTERVAL_MS = 10_000;

function createPermissionWatcher({
  check,
  onChange,
  wantsFast = (verdict) => !verdict.ok,
  isIdle = () => false,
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
      // A probe that couldn't answer says nothing about the grants.
      if (!verdict) return last;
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

  // Each loop remembers the generation it was started in. start, stop and
  // wake bump it, so a loop that is mid-reading when one of them happens ends
  // quietly instead of rescheduling beside its replacement.
  let generation = 0;

  function schedule(delay) {
    if (!running) return;
    const mine = generation;
    timer = setTimer(async () => {
      timer = null;
      let verdict = null;
      try {
        verdict = await readOnce();
      } catch (error) {
        console.error("[permissions] watch failed:", error);
      }
      if (mine !== generation) return;
      if (verdict && isIdle(verdict)) return;
      schedule(!verdict || wantsFast(verdict) ? fastMs : slowMs);
    }, delay);
  }

  return {
    start() {
      if (running) return;
      running = true;
      generation += 1;
      schedule(0);
    },
    stop() {
      running = false;
      generation += 1;
      if (timer) clearTimer(timer);
      timer = null;
    },
    // An immediate reading; the timer carries on regardless.
    pollNow: readOnce,
    // Replace the pending wait with an immediate poll, so a cadence decision
    // that depended on state that just changed (the window opening) applies now.
    wake() {
      if (!running) return;
      generation += 1;
      if (timer) clearTimer(timer);
      timer = null;
      schedule(0);
    },
    latest: () => last,
  };
}

module.exports = { createPermissionWatcher };
