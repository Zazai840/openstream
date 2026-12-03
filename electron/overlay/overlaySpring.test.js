const test = require("node:test");
const assert = require("node:assert/strict");
const { stepSpring } = require("./overlaySpring");

// Source: OPEN-31 plan - lively bars use response 0.14 s, damping 0.62
// ("overshoots slightly"); the calm spring has damping 1 (no overshoot).
function simulate({ response, damping }, target, seconds) {
  const spring = { x: 0, v: 0 };
  let peak = 0;
  for (let t = 0; t < seconds; t += 1 / 60) {
    stepSpring(spring, target, 1 / 60, { response, damping });
    peak = Math.max(peak, spring.x);
  }
  return { final: spring.x, peak };
}

test("the lively spring overshoots its target and then settles on it", () => {
  const { final, peak } = simulate({ response: 0.14, damping: 0.62 }, 1, 1.5);
  assert.ok(peak > 1.02, `expected overshoot, peak was ${peak}`);
  assert.ok(Math.abs(final - 1) < 0.001, `expected to settle on 1, got ${final}`);
});

test("a critically damped spring reaches its target without overshoot", () => {
  const { final, peak } = simulate({ response: 0.12, damping: 1 }, 1, 1.5);
  assert.ok(peak <= 1.001, `expected no overshoot, peak was ${peak}`);
  assert.ok(Math.abs(final - 1) < 0.001);
});

test("a long frame delta does not make the spring diverge", () => {
  const spring = { x: 0, v: 0 };
  stepSpring(spring, 1, 0.05, { response: 0.14, damping: 0.62 });
  assert.ok(Number.isFinite(spring.x) && Math.abs(spring.x) < 2);
});
