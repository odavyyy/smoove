/**
 * 3D camera: the recorded screen is a flat plane in space and the camera looks
 * at the same point the zoom path does, but from an angle. Everything is a pure
 * function of the camera path + settings, so preview, scrubbing and export match.
 *
 * Angles come from "shots": each time the zoom settles somewhere new (or after
 * `changeEvery` seconds) the camera eases into another angle, and it drifts
 * slowly while it stays there.
 */
import type { Camera3DStyle } from '@shared/project';
import { clamp, lerp } from '../math/easing';
import { springStep, type SpringState } from '../math/spring';
import { sampleAt, type SampledTrack } from '../math/track';
import type { CameraFrame, CameraPath } from './solver';

/** yaw, pitch, roll in degrees. */
export type PosePath = SampledTrack<[number, number, number]>;
/** Row-major 3×3. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

const MAX_YAW = 40;
const MAX_PITCH = 26;
const MAX_ROLL = 10;
/** Fractions of the maximum angles; the near side swaps from one shot to the next. */
const SHOTS: Array<[number, number, number]> = [
  [0.85, 0.35, 0.35], [-0.9, -0.3, 0.3], [0.7, -0.55, -0.45], [-1, 0.35, -0.3], [0.6, 0.7, 0.5], [-0.65, 0.6, -0.5], [1, -0.25, 0.25], [-0.75, -0.6, 0.45],
];

/** `view`: part of the screen visible at zoom 1 (below 1 when the recording fills another format). */
export function solvePose(camera: CameraPath, s: Camera3DStyle, view: { x: number; y: number }): PosePath {
  const { rate, values } = camera;
  const n = values.length;
  const dt = 1 / rate;
  const magnify = 1 / Math.max(0.05, Math.min(view.x, view.y));
  const out: PosePath['values'] = new Array(n);

  // which shot each instant belongs to
  const shot = new Int32Array(n);
  if (s.mode === 'auto') {
    let cur = 0;
    let [ax, ay, az] = values[0] ?? [0.5, 0.5, 1];
    let since = 0;
    let moving = false;
    for (let i = 1; i < n; i++) {
      const [x, y, z] = values[i];
      const [px, py, pz] = values[i - 1];
      const speed = (Math.hypot(x - px, y - py) * z * magnify + Math.abs(Math.log(z / pz))) * rate;
      since += dt;
      if (moving) {
        // the whole move is one change, however long it takes
        ax = x; ay = y; az = z;
        if (speed < 0.08) moving = false;
      } else if (since > 0.8 && (Math.hypot(x - ax, y - ay) * z * magnify > 0.22 || Math.abs(Math.log(z / az)) > 0.16)) {
        cur++; since = 0; moving = true;
      } else if (s.changeEvery > 0 && since >= s.changeEvery) {
        cur++; since = 0; ax = x; ay = y; az = z;
      }
      shot[i] = cur;
    }
  }

  // turn together with the pan, which is noticed a moment after it starts
  const lead = Math.round(0.2 * rate);
  const k = clamp(s.intensity, 0, 1);
  const drift = clamp(s.drift, 0, 1);
  const target = (i: number): [number, number, number] => {
    if (s.mode === 'fixed') return [s.yaw, s.pitch, s.roll];
    const j = Math.min(n - 1, i + lead);
    // a wide view needs less angle than a close-up to feel the same
    const near = lerp(0.55, 1, clamp(Math.log(values[j][2] * magnify) / Math.log(1.8), 0, 1));
    const [a, b, c] = SHOTS[shot[j] % SHOTS.length];
    return [a * MAX_YAW * k * near, b * MAX_PITCH * k * near, c * MAX_ROLL * k * near];
  };
  const st: SpringState[] = n ? target(0).map((x) => ({ x, v: 0 })) : [];
  for (let i = 0; i < n; i++) {
    const tg = target(i);
    for (let a = 0; a < 3; a++) st[a] = springStep(st[a], tg[a], 0.75, dt);
    const t = i * dt;
    out[i] = [
      st[0].x + drift * 7 * Math.sin((2 * Math.PI * t) / 11),
      st[1].x + drift * 4 * Math.sin((2 * Math.PI * t) / 8.3 + 1),
      st[2].x + drift * 1.6 * Math.sin((2 * Math.PI * t) / 13 + 2),
    ];
  }
  return { t0: camera.t0, rate, values: out };
}

export function poseAt(path: PosePath, t: number): [number, number, number] {
  const v = sampleAt(path, t);
  return v.length < 3 ? [0, 0, 0] : [v[0], v[1], v[2]];
}

export interface PlaneGeometry {
  /** Whole recorded screen on the canvas (px) at zoom 1. */
  cw: number; ch: number;
  /** Canvas point the camera looks through. */
  ox: number; oy: number;
  /** Camera distance (px): shorter = stronger perspective. */
  focal: number;
}

export function focalLength(perspective: number, W: number, H: number): number {
  return Math.max(W, H) * Math.exp(lerp(Math.log(3), Math.log(0.62), clamp(perspective, 0, 1)));
}

/**
 * Normalized screen position (0..1) → canvas px, homogeneous. The third
 * component is the depth relative to the focus point (1 = in focus) and stays
 * positive only in front of the camera. With no angle it is the flat zoom.
 */
export function planeToCanvas(g: PlaneGeometry, cam: CameraFrame, pose: readonly number[]): Mat3 {
  const rad = Math.PI / 180;
  const [sy, cy] = [Math.sin(pose[0] * rad), Math.cos(pose[0] * rad)];
  const [sp, cp] = [Math.sin(pose[1] * rad), Math.cos(pose[1] * rad)];
  const [sr, cr] = [Math.sin(pose[2] * rad), Math.cos(pose[2] * rad)];
  // screen axes after yaw, pitch and roll
  const X = [cy * cr - sy * sp * sr, cy * sr + sy * sp * cr, (-sy * cp) / g.focal];
  const Y = [-cp * sr, cp * cr, sp / g.focal];
  const dw = g.cw * cam.zoom; const dh = g.ch * cam.zoom;
  const w0 = X[2] * dw; const w1 = Y[2] * dh; const w2 = 1 - cam.cx * w0 - cam.cy * w1;
  const x0 = X[0] * dw; const x1 = Y[0] * dh; const x2 = -cam.cx * x0 - cam.cy * x1;
  const y0 = X[1] * dw; const y1 = Y[1] * dh; const y2 = -cam.cx * y0 - cam.cy * y1;
  return [x0 + g.ox * w0, x1 + g.ox * w1, x2 + g.ox * w2, y0 + g.oy * w0, y1 + g.oy * w1, y2 + g.oy * w2, w0, w1, w2];
}

/** True inverse (not up to scale): applied to a canvas point, the third component is 1 / depth. */
export function invert(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h; const B = f * g - d * i; const C = d * h - e * g;
  const k = 1 / (a * A + b * B + c * C);
  return [A * k, (c * h - b * i) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, (c * d - a * f) * k, C * k, (b * g - a * h) * k, (a * e - b * d) * k];
}

/** Null when the point is behind the camera (or on the horizon). */
export function applyMat(m: Mat3, x: number, y: number): { x: number; y: number } | null {
  const w = m[6] * x + m[7] * y + m[8];
  if (w <= 1e-6) return null;
  return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w };
}
