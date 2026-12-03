// Damped spring used by the overlay's bars and swell. `response` is the
// period in seconds and `damping` the damping ratio (1 settles without
// overshoot; below 1 overshoots). Sub-stepped because the frame delta can be
// long enough (a busy main thread) to make a single explicit step diverge.
(function (root) {
  function stepSpring(spring, target, dt, { response, damping }) {
    const omega = (2 * Math.PI) / response;
    const stiffness = omega * omega;
    const drag = 2 * damping * omega;
    const steps = 4;
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      spring.v += (-stiffness * (spring.x - target) - drag * spring.v) * h;
      spring.x += spring.v * h;
    }
    return spring;
  }

  const api = { stepSpring };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.openstreamSpring = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
