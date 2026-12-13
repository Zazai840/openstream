// The text that could not be placed. It goes on the clipboard the moment the
// panel appears, so the person only has to paste it; the panel's one button
// dismisses it. It also keeps the app the dictation started in, because the
// press that recorded it is gone by the time the panel can show, and the
// panel's click makes OpenStream frontmost: dismiss hands that app back.
function createHeldResultController({ showHeldResult, hideHeldResult, writeClipboard }) {
  let heldText = null;
  let priorApp = null;

  return {
    hold(text, startApp = null) {
      heldText = text;
      priorApp = startApp;
      writeClipboard(text);
      showHeldResult(text);
    },

    dismiss() {
      if (heldText === null) return null;
      const app = priorApp;
      heldText = null;
      priorApp = null;
      hideHeldResult();
      return app;
    },
  };
}

module.exports = { createHeldResultController };
