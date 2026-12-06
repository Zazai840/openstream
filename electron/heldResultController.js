function createHeldResultController({ showHeldResult, hideHeldResult, writeClipboard }) {
  let heldText = null;

  return {
    hold(text) {
      heldText = text;
      showHeldResult(text);
    },

    copy() {
      if (heldText === null) return false;
      writeClipboard(heldText);
      // Copy is the last thing the panel is for; leaving it up made it look
      // like nothing happened.
      heldText = null;
      hideHeldResult();
      return true;
    },

    dismiss() {
      if (heldText === null) return;
      heldText = null;
      hideHeldResult();
    },
  };
}

module.exports = { createHeldResultController };
