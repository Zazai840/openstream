const test = require("node:test");
const assert = require("node:assert/strict");
const { createHeldResultController } = require("./heldResultController");

// Source: OPEN-140's staged Proof dictating overlay - held text that cannot
// be placed is copied for the person, so the panel only needs "Got it".
test("holding a result shows its complete text and puts it on the clipboard", () => {
  const shown = [];
  const clipboardWrites = [];
  const controller = createHeldResultController({
    showHeldResult: (text) => shown.push(text),
    hideHeldResult() {},
    writeClipboard: (text) => clipboardWrites.push(text),
  });

  controller.hold("First paragraph.\n\nSecond paragraph.");

  assert.deepEqual(shown, ["First paragraph.\n\nSecond paragraph."]);
  assert.deepEqual(clipboardWrites, ["First paragraph.\n\nSecond paragraph."]);
});

test("dismissing hides the panel once and leaves the clipboard alone", () => {
  let hides = 0;
  const clipboardWrites = [];
  const controller = createHeldResultController({
    showHeldResult() {},
    hideHeldResult: () => hides++,
    writeClipboard: (text) => clipboardWrites.push(text),
  });

  controller.dismiss();
  assert.equal(hides, 0);
  controller.hold("Old dictation.");
  controller.dismiss();
  controller.dismiss();

  assert.equal(hides, 1);
  assert.deepEqual(clipboardWrites, ["Old dictation."]);
});

// Source: review of the held panel - clicking Got it makes OpenStream frontmost,
// so dismiss must hand back the app the dictation started in.
test("dismissing returns the app the held dictation started in, once", () => {
  const controller = createHeldResultController({
    showHeldResult() {},
    hideHeldResult() {},
    writeClipboard() {},
  });

  controller.hold("Text that could not be typed.", "com.apple.Notes");

  assert.equal(controller.dismiss(), "com.apple.Notes");
  assert.equal(controller.dismiss(), null);
});
