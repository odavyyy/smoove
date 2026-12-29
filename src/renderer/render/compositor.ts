/*
 * Frame compositor — the single renderFrame() used by the editor preview AND
 * the export worker, so what you see is what you export.
 *
 * Layout ideas (padded card with rounded corners + shadow over a background,
 * cursor redrawn over a cursor-free capture, PiP webcam bubble) follow Mouse
 * Studio (c) 2026 moego0, MIT — src/editor.js drawFrame/drawWebcamBubble.
 * Rewritten for Smoove: stateless (camera/cursor come from precomputed paths),
 * resolution-independent sizing, extended cursor/click/webcam styling.
 */
import type { CursorStyle, ClickStyle, ClickEvent, EditState } from '@shared/project';
import { cameraAt } from '@core/camera/solver';
import { applyMat, focalLength, invert, planeToCanvas, poseAt, type Mat3 } from '@core/camera/pose3d';
import { cursorAt, pressAt, type CursorFrame } from '@core/cursor/smoothing';
import { framingAt } from '@core/webcam/framing';
import { projectToStream } from '@core/time/clock';
import { clamp, lerp } from '@core/math/easing';
import type { Scene } from './scene';
import { drawPlane, contentBox, SUBFRAMES } from './plane3d';
import { drawAnnotations, type AnnotationView } from './annotations';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Img = CanvasImageSource & { width?: number; height?: number };

export interface FrameSources {
  screen: Img | null;
  screenW: number;
  screenH: number;
  webcam?: Img | null;
  webcamW?: number;
  webcamH?: number;
  /** Person mask (alpha) for webcam background modes, same aspect as webcam. */
  webcamMask?: Img | null;
  /** Static background images keyed by data URL. */
  images?: Map<string, ImageBitmap | HTMLImageElement>;
  /** Samples of the 3D camera's blur; the preview may use fewer. */
  samples?: number;
}

// ---------------------------------------------------------------------------
// geometry helpers
// ---------------------------------------------------------------------------
export function roundRectPath(c: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

function squirclePath(c: Ctx, x: number, y: number, w: number, h: number): void {
  // superellipse n=4 approximated with 64 segments
  const cx = x + w / 2; const cy = y + h / 2; const a = w / 2; const b = h / 2; const n = 4;
  c.beginPath();
  for (let i = 0; i <= 64; i++) {
    const th = (i / 64) * Math.PI * 2;
    const ct = Math.cos(th); const st = Math.sin(th);
    const px = cx + a * Math.sign(ct) * Math.pow(Math.abs(ct), 2 / n);
    const py = cy + b * Math.sign(st) * Math.pow(Math.abs(st), 2 / n);
    if (i === 0) c.moveTo(px, py); else c.lineTo(px, py);
  }
  c.closePath();
}

/** Visible card; cw × ch is the whole recorded screen at zoom 1 (larger than the card when it fills the frame). */
export interface CardRect { x: number; y: number; w: number; h: number; r: number; cw: number; ch: number }

export function cardRect(edit: EditState, W: number, H: number, srcW: number, srcH: number): CardRect {
  const res = Math.min(W, H) / 1080;
  const pad = (clamp(edit.canvas.padding, 0, 30) / 100) * Math.min(W, H);
  const boxW = Math.max(1, W - pad * 2);
  const boxH = Math.max(1, H - pad * 2);
  const a = srcW > 0 && srcH > 0 ? srcW / srcH : 16 / 9;
  const r = edit.canvas.radius * res;
  if (edit.canvas.fit === 'cover' && edit.canvas.aspect !== 'auto') {
    const cw = Math.max(boxW, boxH * a);
    return { x: pad, y: pad, w: boxW, h: boxH, r, cw, ch: cw / a };
  }
  let w = boxW; let h = boxW / a;
  if (h > boxH) { h = boxH; w = boxH * a; }
  return { x: (W - w) / 2, y: (H - h) / 2, w, h, r, cw: w, ch: h };
}

/** 3D camera: normalized screen position (0..1) → canvas px, and back. */
export interface Tilt { toCanvas: Mat3; toScreen: Mat3 }

function matrixAt(scene: Scene, card: CardRect, t: number): Mat3 {
  const c3 = scene.edit.camera3d;
  const cam = cameraAt(scene.camera, t);
  cam.zoom *= c3.closer;
  return planeToCanvas({ cw: card.cw, ch: card.ch, ox: card.x + card.w / 2, oy: card.y + card.h / 2, focal: focalLength(c3.perspective, scene.width, scene.height) }, cam, poseAt(scene.pose!, t));
}

/**
 * Where the recorded screen lands on the canvas at source time t. With the 3D
 * camera on, dx/dy/dw/dh describe the same screen before it is tilted.
 */
export function screenView(scene: Scene, t: number, sw: number, sh: number): AnnotationView & { card: CardRect; zoom: number; tilt: Tilt | null } {
  const card = cardRect(scene.edit, scene.width, scene.height, sw, sh);
  const cam = cameraAt(scene.camera, t);
  if (scene.pose) cam.zoom *= scene.edit.camera3d.closer;
  const dw = card.cw * cam.zoom; const dh = card.ch * cam.zoom;
  let tilt: Tilt | null = null;
  if (scene.pose) { const m = matrixAt(scene, card, t); tilt = { toCanvas: m, toScreen: invert(m) }; }
  return { card, tilt, zoom: cam.zoom, dw, dh, dx: card.x + card.w / 2 - cam.cx * dw, dy: card.y + card.h / 2 - cam.cy * dh, unit: dh / 1080, frame: 1 / (scene.project.manifest.recording.screen.fps || 30) };
}

// ---------------------------------------------------------------------------
// background + the card's shadow (cached per size + settings: neither changes
// during the video, and a large blurred shadow is the most expensive thing to draw)
// ---------------------------------------------------------------------------
let bgCache: { key: string; canvas: OffscreenCanvas } | null = null;

function paintBackground(c: Ctx, edit: EditState, W: number, H: number, card: CardRect, images: FrameSources['images'], cardShadow: boolean): void {
  const bg = edit.canvas.background;
  const img = bg.kind === 'image' && bg.imageDataUrl ? images?.get(bg.imageDataUrl) : undefined;
  const key = JSON.stringify([bg.kind, bg.colors, bg.angle, bg.blur, bg.imageDataUrl?.length, bg.imageDataUrl?.slice(-64), !!img, W, H, card, cardShadow && edit.canvas.shadow]);
  if (!bgCache || bgCache.key !== key) {
    const oc = new OffscreenCanvas(W, H);
    const g = oc.getContext('2d')!;
    const cols = bg.colors.length ? bg.colors : ['#111'];
    if (bg.kind === 'solid') {
      g.fillStyle = cols[0]; g.fillRect(0, 0, W, H);
    } else if (bg.kind === 'image' && img) {
      const iw = (img as ImageBitmap).width; const ih = (img as ImageBitmap).height;
      const s = Math.max(W / iw, H / ih);
      if (bg.blur > 0) g.filter = `blur(${bg.blur * (Math.min(W, H) / 1080)}px)`;
      g.drawImage(img, (W - iw * s) / 2, (H - ih * s) / 2, iw * s, ih * s);
      g.filter = 'none';
    } else if (bg.kind === 'mesh') {
      g.fillStyle = cols[0]; g.fillRect(0, 0, W, H);
      // deterministic soft blobs
      const spots = [[0.15, 0.2, 0.7], [0.85, 0.3, 0.6], [0.5, 0.95, 0.75], [0.9, 0.9, 0.5]];
      spots.forEach(([x, y, r], i) => {
        const col = cols[(i + 1) % cols.length];
        const rg = g.createRadialGradient(x * W, y * H, 0, x * W, y * H, r * Math.max(W, H));
        rg.addColorStop(0, hexAlpha(col, 0.85));
        rg.addColorStop(1, hexAlpha(col, 0));
        g.fillStyle = rg; g.fillRect(0, 0, W, H);
      });
    } else {
      const ang = (bg.angle * Math.PI) / 180;
      const dx = Math.cos(ang) * W / 2; const dy = Math.sin(ang) * H / 2;
      const lg = g.createLinearGradient(W / 2 - dx, H / 2 - dy, W / 2 + dx, H / 2 + dy);
      cols.forEach((col, i) => lg.addColorStop(cols.length === 1 ? 0 : i / (cols.length - 1), col));
      g.fillStyle = lg; g.fillRect(0, 0, W, H);
    }
    const sh = edit.canvas.shadow;
    if (cardShadow && sh.enabled) {
      const unit = Math.min(W, H) / 1080;
      g.shadowColor = `rgba(0,0,0,${sh.opacity})`;
      g.shadowBlur = sh.blur * unit;
      g.shadowOffsetY = sh.offsetY * unit;
      roundRectPath(g, card.x, card.y, card.w, card.h, card.r);
      g.fillStyle = '#000';
      g.fill();
    }
    bgCache = { key, canvas: oc };
  }
  c.drawImage(bgCache.canvas, 0, 0);
}

function hexAlpha(col: string, a: number): string {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(col.trim());
  if (!m) return col;
  return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})`;
}

// ---------------------------------------------------------------------------
// cursor
// ---------------------------------------------------------------------------
const imgCache = new Map<string, HTMLImageElement | ImageBitmap>();
export function registerCursorImage(url: string, img: HTMLImageElement | ImageBitmap): void { imgCache.set(url, img); }

export function drawCursorShape(c: Ctx, st: CursorStyle, s: number): void {
  c.lineJoin = 'round';
  c.lineCap = 'round';
  const lw = Math.max(0.5, (st.outlineWidth / 30) * s);
  const fillStroke = () => { c.fillStyle = st.fill; c.fill(); if (st.outlineWidth > 0) { c.lineWidth = lw; c.strokeStyle = st.outline; c.stroke(); } };
  switch (st.shape) {
    case 'macos': {
      // Apple-inspired: classic proportions, every corner rounded; meant for dark fill + light outline
      const u = s / 24;
      roundedPolygon(c, [[0, 0], [0, 19.4], [4.7, 15.3], [7.6, 21.9], [10.9, 20.5], [8.1, 14.2], [14.1, 14.1]].map(([px, py]) => [px * u, py * u]), [0.7 * u, 1.5 * u, 1.1 * u, 1.3 * u, 1.3 * u, 1.1 * u, 1.5 * u]);
      c.fillStyle = st.fill; c.fill();
      if (st.outlineWidth > 0) { c.lineWidth = Math.max(0.8, (st.outlineWidth / 30) * s * 1.15); c.strokeStyle = st.outline; c.stroke(); }
      return;
    }
    case 'dot':
      c.beginPath(); c.arc(0, 0, s * 0.32, 0, Math.PI * 2); fillStroke(); return;
    case 'ring':
      c.beginPath(); c.arc(0, 0, s * 0.42, 0, Math.PI * 2);
      c.lineWidth = Math.max(1.5, s * 0.12); c.strokeStyle = st.outline; c.stroke();
      c.lineWidth = Math.max(1, s * 0.08); c.strokeStyle = st.fill; c.stroke(); return;
    case 'crosshair': {
      c.beginPath();
      for (const [x1, y1, x2, y2] of [[-0.5, 0, -0.15, 0], [0.15, 0, 0.5, 0], [0, -0.5, 0, -0.15], [0, 0.15, 0, 0.5]]) { c.moveTo(x1 * s, y1 * s); c.lineTo(x2 * s, y2 * s); }
      c.lineWidth = Math.max(2, s * 0.13); c.strokeStyle = st.outline; c.stroke();
      c.lineWidth = Math.max(1, s * 0.07); c.strokeStyle = st.fill; c.stroke();
      c.beginPath(); c.arc(0, 0, s * 0.05, 0, Math.PI * 2); c.fillStyle = st.fill; c.fill(); return;
    }
    case 'pointer': {
      // hand: index finger up; hotspot at fingertip (0,0)
      const u = s / 24;
      c.beginPath();
      c.moveTo(-1.5 * u, 1 * u);
      c.quadraticCurveTo(-1.5 * u, -1.5 * u, 0.5 * u, -1.5 * u);
      c.quadraticCurveTo(2.5 * u, -1.5 * u, 2.5 * u, 1 * u);
      c.lineTo(2.5 * u, 8 * u);
      c.quadraticCurveTo(5.5 * u, 6.5 * u, 6.5 * u, 9 * u);
      c.quadraticCurveTo(9.5 * u, 8 * u, 10 * u, 10.5 * u);
      c.quadraticCurveTo(13 * u, 10 * u, 13 * u, 13 * u);
      c.lineTo(13 * u, 18 * u);
      c.quadraticCurveTo(13 * u, 24 * u, 6 * u, 24 * u);
      c.lineTo(3 * u, 24 * u);
      c.quadraticCurveTo(-1 * u, 24 * u, -3.5 * u, 19 * u);
      c.lineTo(-7 * u, 12 * u);
      c.quadraticCurveTo(-8 * u, 9.5 * u, -5.5 * u, 9.5 * u);
      c.quadraticCurveTo(-3.5 * u, 9.5 * u, -1.5 * u, 12.5 * u);
      c.closePath();
      fillStroke(); return;
    }
    case 'image': {
      const img = st.imageDataUrl ? imgCache.get(st.imageDataUrl) : undefined;
      if (img) { const iw = (img as ImageBitmap).width || 1; const ih = (img as ImageBitmap).height || 1; const k = s / Math.max(iw, ih); c.drawImage(img, 0, 0, iw * k, ih * k); return; }
      // fall through to arrow when the image is not loaded yet
    }
    // eslint-disable-next-line no-fallthrough
    case 'arrowRound': {
      if (st.shape === 'arrowRound') {
        const u = s / 24;
        c.beginPath();
        c.moveTo(0, 0);
        c.lineTo(0, 19 * u);
        c.quadraticCurveTo(0, 20.5 * u, 1.3 * u, 19.6 * u);
        c.lineTo(5.6 * u, 15.4 * u);
        c.lineTo(12.4 * u, 15.2 * u);
        c.quadraticCurveTo(14 * u, 15 * u, 12.8 * u, 13.8 * u);
        c.closePath();
        fillStroke(); return;
      }
    }
    // eslint-disable-next-line no-fallthrough
    default: {
      // classic arrow with tail
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(0, s * 0.92);
      c.lineTo(s * 0.24, s * 0.69);
      c.lineTo(s * 0.4, s * 1.02);
      c.lineTo(s * 0.53, s * 0.96);
      c.lineTo(s * 0.37, s * 0.64);
      c.lineTo(s * 0.67, s * 0.64);
      c.closePath();
      fillStroke();
    }
  }
}

/** Closed polygon with a per-vertex corner radius (arcTo between edges). */
function roundedPolygon(c: Ctx, pts: number[][], radii: number[]): void {
  const n = pts.length;
  c.beginPath();
  const mid = (a: number[], b: number[]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const start = mid(pts[n - 1], pts[0]);
  c.moveTo(start[0], start[1]);
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % n];
    const m = mid(p, q);
    c.arcTo(p[0], p[1], m[0], m[1], radii[i] ?? 0);
  }
  c.closePath();
}

/**
 * Motion blur: fading copies of the cursor at earlier instants of the same
 * smoothed path (up to 60 ms back). Pure function of t, so preview = export.
 * The copies collapse under the cursor when it stops.
 */
function drawCursorTrail(c: Ctx, st: CursorStyle, scene: Scene, t: number, toCanvas: (x: number, y: number) => { x: number; y: number }, size: number, alpha: number, rot: (f: CursorFrame) => number): void {
  const strength = clamp(st.motionBlur, 0, 1);
  if (strength <= 0 || alpha <= 0.001) return;
  const shutter = 0.06 * strength;
  const now = cursorAt(scene.cursor, t, st.interpolation);
  const old = cursorAt(scene.cursor, Math.max(0, t - shutter), st.interpolation);
  if (!now || !old) return;
  const a0 = toCanvas(now.x, now.y);
  const a1 = toCanvas(old.x, old.y);
  const travel = Math.hypot(a0.x - a1.x, a0.y - a1.y);
  if (travel < size * 0.08) return; // not moving enough to smear
  // enough copies that they overlap into a smear (one every ~5% of the cursor size)
  const N = Math.round(clamp(travel / (size * 0.05), 6, 24));
  const per = 0.42 * strength * Math.min(1, 8 / N);
  c.save();
  for (let i = N; i >= 1; i--) {
    const ti = t - (shutter * i) / N;
    if (ti < 0) continue;
    const f = cursorAt(scene.cursor, ti, st.interpolation);
    if (!f) continue;
    const p = toCanvas(f.x, f.y);
    c.save();
    c.globalAlpha = alpha * per * (1 - i / (N + 1));
    c.translate(p.x, p.y);
    const r = rot(f);
    if (r) c.rotate((r * Math.PI) / 180);
    drawCursorShape(c, st, size);
    c.restore();
  }
  c.restore();
}

function drawCursor(c: Ctx, st: CursorStyle, x: number, y: number, size: number, alpha: number, tiltDeg: number, press: number): void {
  if (alpha <= 0.001) return;
  c.save();
  c.globalAlpha = alpha;
  c.translate(x, y);
  if (tiltDeg) c.rotate((tiltDeg * Math.PI) / 180);
  const sc = lerp(1, st.pressScale, press);
  c.scale(sc, sc);
  if (st.glow.enabled) {
    c.save();
    c.shadowColor = st.glow.color;
    c.shadowBlur = st.glow.radius * (size / 30);
    drawCursorShape(c, st, size);
    c.restore();
  }
  if (st.shadow.enabled) {
    c.shadowColor = st.shadow.color;
    c.shadowBlur = st.shadow.blur * (size / 30);
    c.shadowOffsetX = st.shadow.offsetX * (size / 30);
    c.shadowOffsetY = st.shadow.offsetY * (size / 30);
  }
  drawCursorShape(c, st, size);
  c.restore();
}

// ---------------------------------------------------------------------------
// click effects
// ---------------------------------------------------------------------------
function clickStyleFor(st: CursorStyle, c: ClickEvent): ClickStyle {
  return c.button === 'right' ? st.clickRight : c.button === 'middle' ? st.clickMiddle : st.clickLeft;
}

function drawClick(c: Ctx, cs: ClickStyle, px: number, py: number, p: number, unit: number, W: number, H: number): void {
  const base = 30 * unit * cs.size;
  const e = 1 - Math.pow(1 - p, 3);
  c.save();
  switch (cs.effect) {
    case 'ripple': {
      c.beginPath(); c.arc(px, py, base * (0.3 + e * 1.4), 0, Math.PI * 2);
      c.lineWidth = Math.max(1, 3.5 * unit * (1 - p)); c.strokeStyle = hexAlpha(cs.color, 0.9 * (1 - p)); c.stroke();
      break;
    }
    case 'waves': {
      for (let k = 0; k < 3; k++) {
        const q = clamp(p * 1.5 - k * 0.22, 0, 1);
        if (q <= 0 || q >= 1) continue;
        const eq = 1 - Math.pow(1 - q, 2);
        c.beginPath(); c.arc(px, py, base * (0.25 + eq * 1.5), 0, Math.PI * 2);
        c.lineWidth = Math.max(1, 2.5 * unit * (1 - q)); c.strokeStyle = hexAlpha(cs.color, 0.8 * (1 - q)); c.stroke();
      }
      break;
    }
    case 'orb': {
      const r = base * (0.3 + e);
      const g = c.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, hexAlpha(cs.color, 0.55 * (1 - p)));
      g.addColorStop(1, hexAlpha(cs.color, 0));
      c.fillStyle = g; c.beginPath(); c.arc(px, py, r, 0, Math.PI * 2); c.fill();
      break;
    }
    case 'pressure': {
      c.beginPath(); c.arc(px, py, Math.max(1, base * (1.3 - e)), 0, Math.PI * 2);
      c.lineWidth = Math.max(2, 4 * unit); c.strokeStyle = hexAlpha(cs.color, 0.85 * (1 - p)); c.stroke();
      c.beginPath(); c.arc(px, py, base * 0.45 * e, 0, Math.PI * 2); c.fillStyle = hexAlpha(cs.color, 0.35 * (1 - p)); c.fill();
      break;
    }
    case 'spotlight': {
      const a = 0.45 * Math.sin(Math.PI * clamp(p, 0, 1));
      const r = base * 3;
      const g = c.createRadialGradient(px, py, r * 0.6, px, py, r * 1.4);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, `rgba(0,0,0,${a})`);
      c.fillStyle = g; c.fillRect(0, 0, W, H);
      break;
    }
    default: break;
  }
  c.restore();
}

// ---------------------------------------------------------------------------
// webcam bubble
// ---------------------------------------------------------------------------
export interface BubbleRect { x: number; y: number; w: number; h: number }

export function webcamBubbleRect(edit: EditState, W: number, H: number, scale = 1): BubbleRect {
  const wc = edit.webcam;
  const h = clamp(wc.size, 0.05, 0.8) * H * scale;
  const w = wc.shape === 'circle' ? h : h * clamp(wc.aspect, 0.3, 3);
  const cx = clamp(wc.x, w / 2 / W, 1 - w / 2 / W) * W;
  const cy = clamp(wc.y, h / 2 / H, 1 - h / 2 / H) * H;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

let camCanvas: OffscreenCanvas | null = null;

function bubblePath(c: Ctx, edit: EditState, r: BubbleRect, unit: number): void {
  switch (edit.webcam.shape) {
    case 'circle': c.beginPath(); c.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2); break;
    case 'squircle': squirclePath(c, r.x, r.y, r.w, r.h); break;
    case 'rect': c.beginPath(); c.rect(r.x, r.y, r.w, r.h); break;
    default: roundRectPath(c, r.x, r.y, r.w, r.h, edit.webcam.radius * unit);
  }
}

function drawWebcam(c: Ctx, scene: Scene, t: number, src: FrameSources, W: number, H: number, unit: number): void {
  const edit = scene.edit;
  const cam = src.webcam;
  const vw = src.webcamW ?? 0; const vh = src.webcamH ?? 0;
  if (!edit.webcam.enabled || !cam || !vw || !vh) return;
  const f = scene.framing ? framingAt(scene.framing, t) : { cx: 0.5, cy: 0.5, zoom: 1, bubbleScale: 1, level: 0 };
  const r = webcamBubbleRect(edit, W, H, f.bubbleScale);

  // crop: cover-fit the bubble, then zoom around the framing center
  const bA = r.w / r.h; const vA = vw / vh;
  let sw: number; let sh: number;
  if (vA > bA) { sh = vh; sw = sh * bA; } else { sw = vw; sh = sw / bA; }
  sw /= f.zoom; sh /= f.zoom;
  const sx = clamp(f.cx * vw - sw / 2, 0, vw - sw);
  const sy = clamp(f.cy * vh - sh / 2, 0, vh - sh);

  // background removed: only the person is drawn, no bubble behind or around
  const cutout = edit.webcam.background.mode === 'remove' && !!src.webcamMask;

  // shadow + voice glow under the bubble
  if (!cutout) {
  c.save();
  if (edit.webcam.shadow.enabled) {
    c.shadowColor = `rgba(0,0,0,${edit.webcam.shadow.opacity})`;
    c.shadowBlur = edit.webcam.shadow.blur * unit;
    c.shadowOffsetY = edit.webcam.shadow.blur * 0.35 * unit;
  }
  bubblePath(c, edit, r, unit);
  c.fillStyle = '#000';
  c.fill();
  c.restore();
  }

  // compose the webcam (with background handling) in an offscreen canvas
  const bw = Math.max(2, Math.round(r.w)); const bh = Math.max(2, Math.round(r.h));
  if (!camCanvas || camCanvas.width !== bw || camCanvas.height !== bh) camCanvas = new OffscreenCanvas(bw, bh);
  const g = camCanvas.getContext('2d')!;
  g.save();
  g.clearRect(0, 0, bw, bh);
  if (edit.webcam.mirror) { g.translate(bw, 0); g.scale(-1, 1); }
  const fl = edit.webcam.filters;
  const filter = `brightness(${fl.brightness}) contrast(${fl.contrast}) saturate(${fl.saturation}) grayscale(${fl.grayscale})${fl.blur > 0 ? ` blur(${fl.blur * unit}px)` : ''}`;
  const mode = edit.webcam.background.mode;
  if (mode !== 'none' && src.webcamMask) {
    // 1) person only
    g.filter = filter;
    g.drawImage(cam, sx, sy, sw, sh, 0, 0, bw, bh);
    g.filter = 'none';
    g.globalCompositeOperation = 'destination-in';
    const mw = (src.webcamMask as ImageBitmap).width || vw; const mh = (src.webcamMask as ImageBitmap).height || vh;
    g.drawImage(src.webcamMask, (sx / vw) * mw, (sy / vh) * mh, (sw / vw) * mw, (sh / vh) * mh, 0, 0, bw, bh);
    // 2) background behind the person
    g.globalCompositeOperation = 'destination-over';
    if (mode === 'blur') {
      g.filter = `${filter} blur(${edit.webcam.background.blur * unit}px)`;
      g.drawImage(cam, sx, sy, sw, sh, 0, 0, bw, bh);
      g.filter = 'none';
    } else if (mode === 'color') {
      g.fillStyle = edit.webcam.background.color; g.fillRect(0, 0, bw, bh);
    }
    // 'remove': leave transparent → the scene shows through
    g.globalCompositeOperation = 'source-over';
  } else {
    g.filter = filter;
    g.drawImage(cam, sx, sy, sw, sh, 0, 0, bw, bh);
    g.filter = 'none';
  }
  g.restore();

  c.save();
  bubblePath(c, edit, r, unit);
  c.clip();
  c.drawImage(camCanvas, r.x, r.y, r.w, r.h);
  c.restore();

  if (cutout) return;
  // border + voice-reactive glow
  const glow = edit.webcam.voiceGlow.enabled ? clamp(f.level * edit.webcam.voiceGlow.strength * 1.6, 0, 1) : 0;
  if (edit.webcam.border.enabled || glow > 0.01) {
    c.save();
    bubblePath(c, edit, r, unit);
    if (glow > 0.01) { c.shadowColor = edit.webcam.voiceGlow.color; c.shadowBlur = 28 * unit * glow; }
    c.lineWidth = Math.max(1, (edit.webcam.border.enabled ? edit.webcam.border.width : 2) * unit);
    c.strokeStyle = edit.webcam.border.enabled ? edit.webcam.border.color : hexAlpha(edit.webcam.voiceGlow.color, glow);
    c.stroke();
    if (glow > 0.01 && edit.webcam.border.enabled) { c.strokeStyle = hexAlpha(edit.webcam.voiceGlow.color, glow); c.stroke(); }
    c.restore();
  }
}

// ---------------------------------------------------------------------------
// main entry
// ---------------------------------------------------------------------------

/** Draw the frame at source time `t` (seconds of screen media) into `c` (W×H). */
export function renderFrame(c: Ctx, scene: Scene, t: number, src: FrameSources): void {
  const W = scene.width; const H = scene.height;
  const edit = scene.edit;
  const unit = Math.min(W, H) / 1080;

  const sw = src.screenW || scene.project.manifest.recording.screen.width;
  const sh = src.screenH || scene.project.manifest.recording.screen.height;
  const view = screenView(scene, t, sw, sh);
  const { card, dx, dy, dw, dh } = view;
  if (view.tilt) {
    drawTilted(c, scene, t, src, view, sw, sh);
    drawWebcam(c, scene, t, src, W, H, unit);
    return;
  }
  paintBackground(c, edit, W, H, card, src.images, true);
  const toCanvas = (vx: number, vy: number) => ({ x: dx + (vx / sw) * dw, y: dy + (vy / sh) * dh });

  c.save();
  roundRectPath(c, card.x, card.y, card.w, card.h, card.r);
  c.clip();
  c.fillStyle = '#000';
  c.fillRect(card.x, card.y, card.w, card.h);
  if (src.screen) c.drawImage(src.screen, dx, dy, dw, dh);

  drawAnnotations(c, edit.annotations, t, view, src.screen, sw, sh);
  drawPointer(c, scene, t, toCanvas, card.ch / 1080, view.zoom, W, H);
  c.restore();

  if (edit.canvas.inset.enabled) {
    c.save();
    roundRectPath(c, card.x + 0.5, card.y + 0.5, card.w - 1, card.h - 1, card.r);
    c.lineWidth = edit.canvas.inset.width * unit;
    c.strokeStyle = hexAlpha(edit.canvas.inset.color, 0.18);
    c.stroke();
    c.restore();
  }

  drawWebcam(c, scene, t, src, W, H, unit);
}

/**
 * 3D camera. The part of the screen the camera sees is drawn flat (with
 * annotations, clicks and cursor) and then placed in space by the GPU.
 */
function drawTilted(c: Ctx, scene: Scene, t: number, src: FrameSources, view: ReturnType<typeof screenView>, sw: number, sh: number): void {
  const W = scene.width; const H = scene.height;
  const edit = scene.edit; const c3 = edit.camera3d;
  const unit = Math.min(W, H) / 1080;
  const { card } = view;
  if (c3.blackBackground) { c.fillStyle = '#000'; c.fillRect(0, 0, W, H); } else paintBackground(c, edit, W, H, card, src.images, false);

  // the shutter is centred on t; the last matrix is the exact instant
  const shutter = clamp(c3.motionBlur, 0, 1) / 15;
  const inv: Mat3[] = [];
  const n = Math.min(SUBFRAMES, src.samples ?? SUBFRAMES);
  for (let i = 0; i < n; i++) inv.push(shutter > 0 ? invert(matrixAt(scene, card, Math.max(0, t + shutter * ((i + 0.5) / n - 0.5)))) : view.tilt!.toScreen);
  inv.push(view.tilt!.toScreen);

  const box = contentBox(inv, W, H, view.dw, view.dh);
  const { canvas, g } = box;
  const v: AnnotationView = { ...view, dx: -box.u0 * box.pw, dy: -box.v0 * box.ph, dw: box.pw, dh: box.ph, unit: box.ph / 1080, card: { x: -box.u0 * box.pw, y: -box.v0 * box.ph, w: box.pw, h: box.ph } };
  const k = box.pw / view.dw;
  g.fillStyle = '#000';
  g.fillRect(0, 0, canvas.width, canvas.height);
  if (src.screen) g.drawImage(src.screen, v.dx, v.dy, v.dw, v.dh);
  drawAnnotations(g, edit.annotations, t, v, src.screen, sw, sh);
  drawPointer(g, scene, t, (x, y) => ({ x: v.dx + (x / sw) * v.dw, y: v.dy + (y / sh) * v.dh }), (card.ch / 1080) * k, view.zoom, canvas.width, canvas.height);
  if (edit.canvas.inset.enabled) {
    g.save();
    roundRectPath(g, v.dx, v.dy, v.dw, v.dh, card.r * view.zoom * k);
    g.lineWidth = 2 * edit.canvas.inset.width * unit * view.zoom * k; // half of it falls outside the plane
    g.strokeStyle = hexAlpha(edit.canvas.inset.color, 0.18);
    g.stroke();
    g.restore();
  }

  const s = edit.canvas.shadow;
  c.drawImage(drawPlane({
    W, H, inv, box, planeW: view.dw, planeH: view.dh, radius: card.r * view.zoom,
    depthBlur: clamp(c3.depthBlur, 0, 1) * 90 * unit,
    shadow: s.enabled && !c3.blackBackground ? { opacity: s.opacity, blur: Math.max(1, s.blur * unit * view.zoom), offsetY: s.offsetY * unit * view.zoom } : null,
  }), 0, 0);
}

/** Canvas px of the frame → canvas px of the flat view (dx/dy/dw/dh): the same without the 3D camera. Null = looking past the plane. */
export function toFlat(v: ReturnType<typeof screenView>, x: number, y: number): { x: number; y: number } | null {
  if (!v.tilt) return { x, y };
  const p = applyMat(v.tilt.toScreen, x, y);
  return p && { x: v.dx + p.x * v.dw, y: v.dy + p.y * v.dh };
}

/**
 * Click effects and the cursor. Overlay sizes are defined relative to a card
 * 1080 px tall (`cardUnit`), then follow the zoom.
 */
function drawPointer(c: Ctx, scene: Scene, t: number, toCanvas: (x: number, y: number) => { x: number; y: number }, cardUnit: number, zoom: number, W: number, H: number): void {
  const cs = scene.edit.cursor;
  const clicks = scene.project.clicks;
  for (const ck of clicks) {
    const st = clickStyleFor(cs, ck);
    if (st.effect === 'none') continue;
    const dt = t - ck.t;
    if (dt < 0) break;
    if (dt > st.duration) continue;
    const p = toCanvas(ck.x, ck.y);
    drawClick(c, st, p.x, p.y, dt / st.duration, cardUnit * Math.sqrt(zoom), W, H);
  }
  if (!cs.visible) return;
  const cur = cursorAt(scene.cursor, t, cs.interpolation);
  if (!cur) return;
  const p = toCanvas(cur.x, cur.y);
  const size = cs.size * cardUnit * Math.pow(zoom, 0.75);
  let alpha = 1;
  if (cs.hideWhenIdle > 0 && cur.idle > cs.hideWhenIdle) alpha = clamp(1 - (cur.idle - cs.hideWhenIdle) / 0.4, 0, 1);
  const rot = (f: CursorFrame) => (cs.tilt ? clamp((f.vx / 1500) * cs.tilt, -cs.tilt, cs.tilt) : 0) + (f.swing || 0);
  drawCursorTrail(c, cs, scene, t, toCanvas, size, alpha, rot);
  drawCursor(c, cs, p.x, p.y, size, alpha, rot(cur), pressAt(clicks, t));
}

/**
 * Transparent export: only the cursor and click effects, at the recorded
 * screen's own coordinates (no zoom, background, card or webcam), so the
 * layer lines up with another recording of the same screen.
 */
export function renderCursorLayer(c: Ctx, scene: Scene, t: number): void {
  const W = scene.width; const H = scene.height;
  const rec = scene.project.manifest.recording.screen;
  c.clearRect(0, 0, W, H);
  drawPointer(c, scene, t, (x, y) => ({ x: (x / rec.width) * W, y: (y / rec.height) * H }), H / 1080, 1, W, H);
}

/** Webcam media time for project time t. */
export function webcamTimeFor(scene: Scene, t: number): number {
  const rec = scene.project.manifest.recording;
  if (!rec.webcam) return t;
  return projectToStream(rec.screen, rec.webcam, t);
}
