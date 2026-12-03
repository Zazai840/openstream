// The overlay fades out for `ms` before the window is hidden. A new
// recording must be able to cancel that pending hide, or the pill would
// vanish a moment after it was shown again.
function createOverlayFade({ sendLeaving, hide, setTimer = setTimeout, clearTimer = clearTimeout, ms = 150 }) {
  let timer = null;

  return {
    leave() {
      if (timer) return;
      sendLeaving();
      timer = setTimer(() => {
        timer = null;
        hide();
      }, ms);
    },
    cancel() {
      if (!timer) return;
      clearTimer(timer);
      timer = null;
    },
    isLeaving() {
      return timer !== null;
    },
  };
}

module.exports = { createOverlayFade };
