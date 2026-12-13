// The text that could not be placed. It goes on the clipboard the moment the
// panel appears, so the person only has to paste it; the panel's one button
// dismisses it.
function createHeldResultController({ showHeldResult, hideHeldResult, writeClipboard }) {
  let heldText = null;

  return {
    hold(text) {
      heldText = text;
      writeClipboard(text);
      showHeldResult(text);
    },

    dismiss() {
      if (heldText === null) return;
      heldText = null;
      hideHeldResult();
    },
  };
}

module.exports = { createHeldResultController };
