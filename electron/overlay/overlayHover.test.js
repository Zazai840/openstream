const test = require("node:test");
const assert = require("node:assert/strict");
const { pointerOverPill } = require("./overlayHover");

// Source: captain - hovering shows a cross that cancels. The pill is 132x36;
// the cross is an 18px circle 8px from the right edge, centred vertically.
const bounds = { x: 669, y: 821, width: 132, height: 36 };

test("a pointer outside the pill is not over it", () => {
  assert.deepEqual(pointerOverPill({ x: 600, y: 839 }, bounds), { over: false, overCancel: false });
  assert.deepEqual(pointerOverPill({ x: 735, y: 860 }, bounds), { over: false, overCancel: false });
});

test("a pointer on the pill body is over the pill but not the cross", () => {
  assert.deepEqual(pointerOverPill({ x: 700, y: 839 }, bounds), { over: true, overCancel: false });
});

test("a pointer on the cross is over the cancel control", () => {
  // cross spans x 775..793 and y 830..848
  assert.deepEqual(pointerOverPill({ x: 783, y: 839 }, bounds), { over: true, overCancel: true });
  assert.equal(pointerOverPill({ x: 774, y: 839 }, bounds).overCancel, false);
  assert.equal(pointerOverPill({ x: 794, y: 839 }, bounds).overCancel, false);
});
