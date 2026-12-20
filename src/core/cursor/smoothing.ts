/**
 * Offline cursor smoothing. The raw track is resampled at a fixed rate and run
 * through a velocity-adaptive critically damped spring, forward in time, so the
 * smoothed cursor is a pure function of (track, settings) — identical in
 * preview and export.
 *
 * The velocity-adaptive idea (follow loosely on small moves, catch up on fast
 * flicks so the cursor doesn't lag off its target) comes from Mouse Studio
 * (c) 2026 moego0, MIT — src/editor.js. Reimplemented here as a fixed-step
 * spring instead of a per-frame lerp.
 */
import type { ClickEvent, CursorSample, CursorStyle } from '@shared/project';
import { clamp, lerp } from '../math/easing';
import { springStep, type SpringState } from '../math/spring';

export const CURSOR_RATE = 120;

export interface SmoothCursor {
  rate: number;
  x: Float32Array; // video pixels
  y: Float32Array;
  /** Seconds since the cursor last moved (for idle fade). */
  idle: Float32Array;
  /** Instantaneous horizontal velocity (px/s) for tilt. */
  vx: Float32Array;
  has: boolean;
}

export function smoothCursor(
  raw: readonly CursorSample[], duration: number, style: Pick<CursorStyle, 'smoothing' | 'speed'>,
): SmoothCursor {
  const rate = CURSOR_RATE;
  const n = Math.max(2, Math.ceil(Math.max(0, duration) * rate) + 1);
  const x = new Float32Array(n);
  const y = new Float32Array(n);
  const idle = new Float32Array(n);
  const vx = new Float32Array(n);
  if (!raw.length) return { rate, x, y, idle, vx, has: false };

  // linear resample of the raw track
  const rx = new Float64Array(n);
  const ry = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    while (j < raw.length - 1 && raw[j + 1].t <= t) j++;
    const a = raw[j];
    const b = raw[Math.min(j + 1, raw.length - 1)];
    if (t <= raw[0].t || b.t <= a.t) { rx[i] = t <= raw[0].t ? raw[0].x : a.x; ry[i] = t <= raw[0].t ? raw[0].y : a.y; continue; }
    const k = clamp((t - a.t) / (b.t - a.t), 0, 1);
    rx[i] = lerp(a.x, b.x, k);
    ry[i] = lerp(a.y, b.y, k);
  }

  const sm = clamp(style.smoothing, 0, 1);
  const speed = clamp(style.speed, 0.1, 5);
  const dt = 1 / rate;
  // smoothing 0 → effectively raw (40 Hz), 1 → very floaty (1.5 Hz)
  const baseF = lerp(40, 1.5, Math.pow(sm, 0.6)) * speed;
  let sx: SpringState = { x: rx[0], v: 0 };
  let sy: SpringState = { x: ry[0], v: 0 };
  for (let i = 0; i < n; i++) {
    const dist = Math.hypot(rx[i] - sx.x, ry[i] - sy.x);
    // catch up on big gaps (≈ >120 px) so fast flicks land on target
    const f = baseF * (1 + clamp(dist / 120, 0, 4));
    sx = springStep(sx, rx[i], f, dt);
    sy = springStep(sy, ry[i], f, dt);
    x[i] = sx.x;
    y[i] = sy.x;
    vx[i] = sx.v;
    const moved = i > 0 && Math.hypot(rx[i] - rx[i - 1], ry[i] - ry[i - 1]) > 0.5;
    idle[i] = i === 0 || moved ? 0 : idle[i - 1] + dt;
  }
  return { rate, x, y, idle, vx, has: true };
}

function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

export interface CursorFrame { x: number; y: number; idle: number; vx: number }

export function cursorAt(c: SmoothCursor, t: number, interp: CursorStyle['interpolation']): CursorFrame | null {
  if (!c.has) return null;
  const n = c.x.length;
  const f = clamp(t * c.rate, 0, n - 1);
  const i = Math.floor(f);
  const k = f - i;
  const i0 = Math.max(0, i - 1);
  const i2 = Math.min(n - 1, i + 1);
  const i3 = Math.min(n - 1, i + 2);
  let x: number;
  let y: number;
  if (interp === 'catmull') {
    x = catmull(c.x[i0], c.x[i], c.x[i2], c.x[i3], k);
    y = catmull(c.y[i0], c.y[i], c.y[i2], c.y[i3], k);
  } else {
    x = lerp(c.x[i], c.x[i2], k);
    y = lerp(c.y[i], c.y[i2], k);
  }
  return { x, y, idle: c.idle[i], vx: lerp(c.vx[i], c.vx[i2], k) };
}

/** Is a mouse button held at time t? Returns press progress info for the press animation. */
export function pressAt(clicks: readonly ClickEvent[], t: number): number {
  // returns 0..1 "pressedness" with 60 ms attack/release
  let p = 0;
  for (const c of clicks) {
    if (c.t > t + 0.06) break;
    const dur = Math.max(0.08, c.dur || 0.1);
    if (t < c.t - 0.0) continue;
    const rel = t - c.t;
    let v = 0;
    if (rel < 0.06) v = rel / 0.06;
    else if (rel < dur) v = 1;
    else if (rel < dur + 0.08) v = 1 - (rel - dur) / 0.08;
    if (v > p) p = v;
  }
  return clamp(p, 0, 1);
}
