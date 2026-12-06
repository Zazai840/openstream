const test = require("node:test");
const assert = require("node:assert/strict");
const { captureWindow, inCaptureWindow } = require("./traffic");

// Intent: capture daily from 5 days before the post to 14 days after, and two
// days more because GitHub's traffic reading lags about two days (day 1 = post date).
test("the window runs from 5 days before the post to 16 days after it", () => {
  assert.deepEqual(captureWindow("2027-01-12"), { start: "2027-01-07", end: "2027-01-28" });
});

test("capture runs on the window's first and last days and not outside it", () => {
  assert.equal(inCaptureWindow("2027-01-12", "2027-01-06"), false);
  assert.equal(inCaptureWindow("2027-01-12", "2027-01-07"), true);
  assert.equal(inCaptureWindow("2027-01-12", "2027-01-28"), true);
  assert.equal(inCaptureWindow("2027-01-12", "2027-01-29"), false);
});

test("without a post date nothing is captured", () => {
  assert.equal(inCaptureWindow(null, "2027-01-12"), false);
});

test("a malformed post date is refused", () => {
  assert.throws(() => captureWindow("12 January"), /YYYY-MM-DD/);
});
