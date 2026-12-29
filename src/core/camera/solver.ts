/**
 * Camera solver — turns raw cursor/click data + zoom settings into a camera
 * path (center + zoom over source time). Runs offline over the whole
 * recording with a fixed time step, so the same inputs always produce the same
 * path: preview, scrubbing and export all read from it.
 *
 * Four independent modes, merged by priority:
 *   manual keyframes  >  click zoom  >  idle action  >  motion follow  >  neutral
 * Auto modes go through a critically damped spring (separate in/out speeds,
 * zoom animated in log space); manual keyframes use their own easing curve and
 * are blended over the spring output.
 */
import type { ClickEvent, CursorSample, ZoomSettings, ZoomKeyframe, ClickZoomRule } from '@shared/project';
import { clamp, ease, lerp } from '../math/easing';
import { springStep, type SpringState } from '../math/spring';
import { sampleAt, type SampledTrack } from '../math/track';

export const CAMERA_RATE = 60;

export type CameraSource = 'neutral' | 'motion' | 'idle' | 'click' | 'manual';

export interface CameraPath extends SampledTrack<[number, number, number]> {
  /** Ranges where auto/manual zoom is engaged (for timeline display). */
  regions: Array<{ start: number; end: number; source: CameraSource }>;
}

export interface CameraFrame { cx: number; cy: number; zoom: number }

export interface SolverInput {
  duration: number;
  width: number;
  height: number;
  cursor: readonly CursorSample[];
  clicks: readonly ClickEvent[];
  settings: ZoomSettings;
  /** Part of the screen visible at zoom 1 on each axis; below 1 when the recording fills another format. */
  view?: { x: number; y: number };
  /** Overrides settings.edges. */
  edges?: EdgeMode;
}

interface Target { zoom: number; cx: number; cy: number; source: CameraSource }

const MOVE_EPS = 0.0015; // normalized distance considered "movement" between samples

/** Resample the cursor onto the solver grid (normalized 0..1). */
export function resampleCursor(
  cursor: readonly CursorSample[], width: number, height: number, n: number, rate: number,
): { x: Float64Array; y: Float64Array; has: boolean } {
  const x = new Float64Array(n).fill(0.5);
  const y = new Float64Array(n).fill(0.5);
  if (!cursor.length || width <= 0 || height <= 0) return { x, y, has: false };
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    while (j < cursor.length - 1 && cursor[j + 1].t <= t) j++;
    const a = cursor[j];
    const b = cursor[Math.min(j + 1, cursor.length - 1)];
    let px = a.x;
    let py = a.y;
    if (t <= cursor[0].t) { px = cursor[0].x; py = cursor[0].y; } else if (b.t > a.t && t > a.t) {
      const k = clamp((t - a.t) / (b.t - a.t), 0, 1);
      px = lerp(a.x, b.x, k);
      py = lerp(a.y, b.y, k);
    }
    x[i] = clamp(px / width, 0, 1);
    y[i] = clamp(py / height, 0, 1);
  }
  return { x, y, has: true };
}

/** 'loose': 3D camera only, lets a good part of the empty space past the edge into the frame. */
export type EdgeMode = ZoomSettings['edges'] | 'loose';

/** Clamp a center so a viewport of zoom z stays inside the frame. */
export function clampCenter(c: number, zoom: number, edges: EdgeMode, view = 1): number {
  const half = (0.5 * view) / Math.max(1, zoom);
  if (edges === 'free') return c;
  if (edges === 'clamp') return clamp(c, half, 1 - half);
  // elastic: allow up to 8% of the viewport past the edge, softly
  const lo = half;
  const hi = 1 - half;
  const give = half * (edges === 'loose' ? 0.5 : 0.16);
  if (c < lo) return lo - give * Math.tanh((lo - c) / give);
  if (c > hi) return hi + give * Math.tanh((c - hi) / give);
  return c;
}

/** Shift `center` minimally so [lo, hi] fits within the inner part of the viewport. */
function containRange(center: number, lo: number, hi: number, zoom: number, margin: number): number {
  const half = (0.5 / zoom) * (1 - 2 * margin);
  if (hi - lo >= 2 * half) return (lo + hi) / 2;
  if (lo < center - half) return lo + half;
  if (hi > center + half) return hi - half;
  return center;
}

function clickRule(s: ZoomSettings, c: ClickEvent): ClickZoomRule {
  if (c.double) return s.click.double;
  return s.click[c.button];
}

/** Manual keyframe weight at time t (0..1), eased. */
export function keyframeWeight(k: ZoomKeyframe, t: number): number {
  const tin = Math.max(0, k.transitionIn);
  const tout = Math.max(0, k.transitionOut);
  if (t < k.t - tin || t > k.t + k.duration + tout) return 0;
  if (t < k.t) return tin > 0 ? ease(k.easing, (t - (k.t - tin)) / tin) : 1;
  if (t <= k.t + k.duration) return 1;
  return tout > 0 ? 1 - ease(k.easing, (t - (k.t + k.duration)) / tout) : 0;
}

/**
 * Where the camera rests on one axis at zoom 1. The whole axis is visible: the
 * middle. Otherwise it follows the cursor, moving only when it gets near the
 * edge of the view and a little ahead of time.
 */
function restCenter(p: Float64Array, view: number, has: boolean, look: number): Float64Array {
  const out = new Float64Array(p.length).fill(0.5);
  if (view >= 0.999 || !has) return out;
  let c = p[0];
  for (let i = 0; i < p.length; i++) {
    const a = p[i]; const b = p[Math.min(p.length - 1, i + look)];
    c = containRange(c, Math.min(a, b), Math.max(a, b), 1 / view, 0.3);
    out[i] = c;
  }
  return out;
}

export function solveCamera(input: SolverInput): CameraPath {
  const { settings: s, duration } = input;
  const rate = CAMERA_RATE;
  const edges = input.edges ?? s.edges;
  const dt = 1 / rate;
  const n = Math.max(2, Math.ceil(Math.max(0, duration) * rate) + 1);
  const cur = resampleCursor(input.cursor, input.width, input.height, n, rate);
  const maxZ = Math.max(1, s.maxZoom);
  const vx = clamp(input.view?.x ?? 1, 0.01, 1);
  const vy = clamp(input.view?.y ?? 1, 0.01, 1);
  const lookN = Math.round(0.35 * rate);
  const restX = restCenter(cur.x, vx, cur.has, lookN);
  const restY = restCenter(cur.y, vy, cur.has, lookN);

  // --- per-sample movement + idle time -----------------------------------
  const moving = new Uint8Array(n);
  const idleFor = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const d = Math.hypot(cur.x[i] - cur.x[i - 1], cur.y[i] - cur.y[i - 1]);
    moving[i] = d > MOVE_EPS ? 1 : 0;
    idleFor[i] = moving[i] ? 0 : idleFor[i - 1] + dt;
  }

  // --- motion follow state machine ----------------------------------------
  const motion: Target[] = new Array(n);
  {
    const m = s.motion;
    const z = clamp(m.zoom, 1, maxZ);
    const win = Math.max(2, Math.round(m.windowSec * rate));
    const look = Math.max(0, Math.round(m.lookahead * rate));
    let state: 'out' | 'in' = 'out';
    let fitTime = 0;
    let spreadTime = 0;
    let cx = 0.5;
    let cy = 0.5;
    for (let i = 0; i < n; i++) {
      if (!(s.enabled && m.enabled && cur.has)) { motion[i] = { zoom: 1, cx: restX[i], cy: restY[i], source: 'neutral' }; continue; }
      const hiI = Math.min(n - 1, i + look);
      const loI = Math.max(0, hiI - win);
      let minX = 1; let maxX = 0; let minY = 1; let maxY = 0; let path = 0;
      for (let k = loI; k <= hiI; k++) {
        const px = cur.x[k]; const py = cur.y[k];
        if (px < minX) minX = px; if (px > maxX) maxX = px;
        if (py < minY) minY = py; if (py > maxY) maxY = py;
        if (k > loI) path += Math.hypot(px - cur.x[k - 1], py - cur.y[k - 1]);
      }
      const fits = maxX - minX <= (vx / z) * 0.8 && maxY - minY <= (vy / z) * 0.8;
      const active = path > MOVE_EPS * 4;
      if (fits && active) { fitTime += dt; spreadTime = 0; } else if (!fits) { spreadTime += dt; fitTime = 0; }
      if (state === 'out' && fits && active && fitTime >= m.dwell) {
        state = 'in';
        cx = (minX + maxX) / 2;
        cy = (minY + maxY) / 2;
      } else if (state === 'in' && !fits && spreadTime >= m.holdAfter) {
        state = 'out';
      }
      if (state === 'in') {
        cx = containRange(cx, minX, maxX, z / vx, m.minMove);
        cy = containRange(cy, minY, maxY, z / vy, m.minMove);
        motion[i] = { zoom: z, cx, cy, source: 'motion' };
      } else {
        motion[i] = { zoom: 1, cx: restX[i], cy: restY[i], source: 'neutral' };
      }
    }
  }

  // --- click windows ------------------------------------------------------
  const clickT: Array<Target | null> = new Array(n).fill(null);
  if (s.enabled && s.click.enabled) {
    const lead = 0.25;
    for (const c of input.clicks) {
      const r = clickRule(s, c);
      if (!r || !r.enabled) continue;
      const a = Math.max(0, Math.floor((c.t - lead) * rate));
      const b = Math.min(n - 1, Math.ceil((c.t + r.hold) * rate));
      const tgt: Target = {
        zoom: clamp(r.zoom, 1, maxZ),
        cx: clamp(c.x / Math.max(1, input.width), 0, 1),
        cy: clamp(c.y / Math.max(1, input.height), 0, 1),
        source: 'click',
      };
      for (let i = a; i <= b; i++) clickT[i] = tgt; // later clicks override earlier ones
    }
  }

  // --- merge auto targets -------------------------------------------------
  const targets: Target[] = new Array(n);
  let frozen: Target | null = null;
  for (let i = 0; i < n; i++) {
    let t: Target = motion[i];
    const idle = s.enabled && s.idle.enabled && cur.has && idleFor[i] >= s.idle.after;
    if (idle) {
      const prev = i > 0 ? targets[i - 1] : t;
      switch (s.idle.action) {
        case 'zoomIn': t = { zoom: clamp(s.idle.zoom, 1, maxZ), cx: cur.x[i], cy: cur.y[i], source: 'idle' }; break;
        case 'hold': t = { ...prev, source: prev.zoom > 1.001 ? 'idle' : prev.source }; break;
        case 'reset': t = { zoom: 1, cx: restX[i], cy: restY[i], source: 'idle' }; break;
        case 'freeze': frozen = frozen ?? { ...prev }; t = { ...frozen, source: 'idle' }; break;
      }
    } else {
      frozen = null;
    }
    if (clickT[i]) t = clickT[i] as Target;
    targets[i] = t;
  }

  // --- spring smoothing (log-zoom, fixed step) ----------------------------
  const values: Array<[number, number, number]> = new Array(n);
  let zS: SpringState = { x: 0, v: 0 }; // log zoom
  let xS: SpringState = { x: clampCenter(restX[0], 1, edges, vx), v: 0 };
  let yS: SpringState = { x: clampCenter(restY[0], 1, edges, vy), v: 0 };
  const panDamp = 1 - clamp(s.motion.smoothing, 0, 0.95) * 0.6;
  for (let i = 0; i < n; i++) {
    const tg = targets[i];
    const lz = Math.log(tg.zoom);
    const zoomingIn = lz > zS.x + 1e-4;
    const fz = zoomingIn ? s.motion.inSpeed : s.motion.outSpeed;
    zS = springStep(zS, lz, Math.max(0.05, fz), dt);
    const zNow = Math.exp(zS.x);
    const fp = Math.max(0.05, Math.max(s.motion.inSpeed, s.motion.outSpeed) * panDamp);
    const tcx = clampCenter(tg.cx, tg.zoom, edges, vx);
    const tcy = clampCenter(tg.cy, tg.zoom, edges, vy);
    xS = springStep(xS, tcx, fp, dt);
    yS = springStep(yS, tcy, fp, dt);
    values[i] = [xS.x, yS.x, Math.max(1, zNow)];
  }

  // --- manual keyframes (eased, blended over the auto result) ------------
  const manual = [...s.manual].sort((a, b) => a.t - b.t);
  if (manual.length) {
    for (let i = 0; i < n; i++) {
      const t = i / rate;
      let bestW = 0;
      let best: ZoomKeyframe | null = null;
      for (const k of manual) {
        const w = keyframeWeight(k, t);
        if (w > bestW) { bestW = w; best = k; }
      }
      if (!best || bestW <= 0) continue;
      const kx = best.followCursor ? cur.x[i] : best.x;
      const ky = best.followCursor ? cur.y[i] : best.y;
      const kz = clamp(best.zoom, 1, maxZ);
      const [ax, ay, az] = values[i];
      const z = Math.exp(lerp(Math.log(az), Math.log(kz), bestW));
      values[i] = [lerp(ax, clampCenter(kx, kz, edges, vx), bestW), lerp(ay, clampCenter(ky, kz, edges, vy), bestW), z];
      targets[i] = { ...targets[i], source: bestW > 0.5 ? 'manual' : targets[i].source };
    }
  }

  // final clamp against the *actual* zoom so the frame never shows outside
  for (let i = 0; i < n; i++) {
    const v = values[i];
    values[i] = [clampCenter(v[0], v[2], edges, vx), clampCenter(v[1], v[2], edges, vy), v[2]];
  }

  return { t0: 0, rate, values, regions: buildRegions(targets, rate) };
}

function buildRegions(targets: Target[], rate: number): CameraPath['regions'] {
  const out: CameraPath['regions'] = [];
  let cur: { start: number; source: CameraSource } | null = null;
  for (let i = 0; i < targets.length; i++) {
    const on = targets[i].zoom > 1.001 || targets[i].source === 'manual';
    const src = targets[i].source;
    if (on && (!cur || cur.source !== src)) {
      if (cur) out.push({ start: cur.start, end: i / rate, source: cur.source });
      cur = { start: i / rate, source: src };
    } else if (!on && cur) {
      out.push({ start: cur.start, end: i / rate, source: cur.source });
      cur = null;
    }
  }
  if (cur) out.push({ start: cur.start, end: (targets.length - 1) / rate, source: cur.source });
  return out;
}

export function cameraAt(path: CameraPath, t: number): CameraFrame {
  const v = sampleAt(path, t);
  if (v.length < 3) return { cx: 0.5, cy: 0.5, zoom: 1 };
  return { cx: v[0], cy: v[1], zoom: v[2] };
}
