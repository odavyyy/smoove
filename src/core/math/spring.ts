/**
 * Critically damped spring integrated analytically per step, so the result is
 * independent of the step size (deterministic for preview and export).
 * `freq` is the natural frequency in Hz: higher = snappier.
 */
export interface SpringState { x: number; v: number }

export function springStep(s: SpringState, target: number, freq: number, dt: number): SpringState {
  if (freq <= 0) return { x: target, v: 0 };
  const w = 2 * Math.PI * freq;
  const x0 = s.x - target;
  const e = Math.exp(-w * dt);
  const x = (x0 + (s.v + w * x0) * dt) * e;
  const v = (s.v - (s.v + w * x0) * w * dt) * e;
  return { x: x + target, v };
}
