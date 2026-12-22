/** Draws annotations over the recorded screen, under the cursor. Pure function of t: preview = export. */
import type { Annotation } from '@shared/project';
import { edges, opacityAt } from '@core/annotations';
import { clamp, lerp } from '@core/math/easing';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface AnnotationView {
  /** Recorded screen on the canvas: origin and size in canvas px (after zoom). */
  dx: number; dy: number; dw: number; dh: number;
  /** Canvas px per px of a screen 1080 px tall. */
  unit: number;
  /** Duration of one recorded frame (s). */
  frame: number;
  /** Visible card in canvas px. */
  card: { x: number; y: number; w: number; h: number };
}

const LINE = 1.25;
const font = (px: number) => `600 ${px}px "Segoe UI", system-ui, sans-serif`;

/** Box of a text annotation in canvas px, centred on its position. */
export function textBox(c: Ctx, a: Annotation, v: AnnotationView): { x: number; y: number; w: number; h: number; px: number; lines: string[] } {
  const px = Math.max(1, a.size * v.unit);
  const lines = a.text.split('\n');
  c.save();
  c.font = font(px);
  const w = Math.max(px, ...lines.map((l) => c.measureText(l).width)) + px * 0.9;
  c.restore();
  const h = lines.length * px * LINE + px * 0.45;
  return { x: v.dx + a.x * v.dw - w / 2, y: v.dy + a.y * v.dh - h / 2, w, h, px, lines };
}

/** Back to front: hidden areas first so they can never cover (or miss) another annotation. */
const RANK: Record<Annotation['kind'], number> = { blur: 0, highlight: 1, box: 2, arrow: 3, text: 4 };
export const drawOrder = (list: readonly Annotation[]): Annotation[] => [...list].sort((a, b) => RANK[a.kind] - RANK[b.kind]);

export function drawAnnotations(c: Ctx, list: readonly Annotation[], t: number, v: AnnotationView, screen: CanvasImageSource | null, sw: number, sh: number): void {
  if (!list?.length) return;
  for (const a of drawOrder(list)) {
    const o = opacityAt(a, t, v.frame);
    if (o <= 0) continue;
    c.save();
    c.globalAlpha = o;
    switch (a.kind) {
      case 'blur': drawHidden(c, a, v, screen, sw, sh); break;
      case 'highlight': {
        const r = rect(a, v);
        c.fillStyle = `rgba(0,0,0,${clamp(a.strength, 0, 1)})`;
        c.beginPath();
        c.rect(v.card.x, v.card.y, v.card.w, v.card.h);
        c.roundRect(r.x, r.y, r.w, r.h, Math.min(12 * v.unit, r.w / 2, r.h / 2));
        c.fill('evenodd');
        break;
      }
      case 'box': {
        const r = rect(a, v);
        shadow(c, v);
        c.lineWidth = a.thickness * v.unit;
        c.strokeStyle = a.color;
        c.beginPath();
        c.roundRect(r.x, r.y, r.w, r.h, Math.min(12 * v.unit, r.w / 2, r.h / 2));
        c.stroke();
        break;
      }
      case 'arrow': drawArrow(c, a, v, a.start <= 0 ? 1 : clamp((t - a.start) / Math.min(0.35, (a.end - a.start) / 2 || 1), 0, 1)); break;
      case 'text': {
        const b = textBox(c, a, v);
        if (a.filled) {
          shadow(c, v);
          c.fillStyle = a.color;
          c.beginPath(); c.roundRect(b.x, b.y, b.w, b.h, b.px * 0.3); c.fill();
          c.shadowColor = 'transparent';
        } else shadow(c, v);
        c.font = font(b.px);
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillStyle = a.filled ? inkOn(a.color) : a.color;
        b.lines.forEach((l, i) => c.fillText(l, b.x + b.w / 2, b.y + b.h / 2 + (i - (b.lines.length - 1) / 2) * b.px * LINE));
        break;
      }
    }
    c.restore();
  }
}

function rect(a: Annotation, v: AnnotationView): { x: number; y: number; w: number; h: number } {
  const e = edges(a);
  return { x: v.dx + e.x0 * v.dw, y: v.dy + e.y0 * v.dh, w: (e.x1 - e.x0) * v.dw, h: (e.y1 - e.y0) * v.dh };
}
function shadow(c: Ctx, v: AnnotationView): void {
  c.shadowColor = 'rgba(0,0,0,0.45)'; c.shadowBlur = 10 * v.unit; c.shadowOffsetY = 2 * v.unit;
}
/** Black or white, whichever reads better on the colour. */
export function inkOn(color: string): string {
  const m = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})/i.exec(color);
  if (!m) return '#ffffff';
  const [r, g, b] = m.slice(1).map((x) => { const s = parseInt(x, 16) / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18 ? '#0c0e12' : '#ffffff';
}

function drawArrow(c: Ctx, a: Annotation, v: AnnotationView, grow: number): void {
  const k = 1 - (1 - grow) ** 3;
  const x0 = v.dx + a.x * v.dw; const y0 = v.dy + a.y * v.dh;
  const x1 = x0 + a.w * v.dw * k; const y1 = y0 + a.h * v.dh * k;
  const len = Math.hypot(x1 - x0, y1 - y0);
  if (len < 1) return;
  const th = a.thickness * v.unit;
  const head = Math.min(th * 4, len * 0.6);
  const ux = (x1 - x0) / len; const uy = (y1 - y0) / len;
  const bx = x1 - ux * head * 0.85; const by = y1 - uy * head * 0.85;
  // one closed outline: line and head share a single shadow
  const s = th / 2; const hw = head * 0.6;
  shadow(c, v);
  c.fillStyle = a.color;
  c.beginPath();
  c.arc(x0, y0, s, Math.atan2(uy, ux) + Math.PI / 2, Math.atan2(uy, ux) - Math.PI / 2);
  c.lineTo(bx + uy * s, by - ux * s);
  c.lineTo(x1 - ux * head + uy * hw, y1 - uy * head - ux * hw);
  c.lineTo(x1, y1);
  c.lineTo(x1 - ux * head - uy * hw, y1 - uy * head + ux * hw);
  c.lineTo(bx - uy * s, by + ux * s);
  c.closePath();
  c.fill();
}

let tiny: OffscreenCanvas | null = null;
/**
 * The area is reduced to a few cells (14 to 60 px of a 1080p screen each) and
 * only those reach the frame: what was there is not in the exported video.
 */
function drawHidden(c: Ctx, a: Annotation, v: AnnotationView, screen: CanvasImageSource | null, sw: number, sh: number): void {
  const e = edges(a);
  const x0 = clamp(e.x0, 0, 1); const y0 = clamp(e.y0, 0, 1); const x1 = clamp(e.x1, 0, 1); const y1 = clamp(e.y1, 0, 1);
  if (x1 <= x0 || y1 <= y0) return;
  // whole pixels, outwards: no thin line of the original along the edge
  const px = Math.floor(v.dx + x0 * v.dw); const py = Math.floor(v.dy + y0 * v.dh);
  const pw = Math.ceil(v.dx + x1 * v.dw) - px; const ph = Math.ceil(v.dy + y1 * v.dh) - py;
  if (a.hide === 'solid' || !screen) { c.fillStyle = a.color; c.fillRect(px, py, pw, ph); return; }
  const cell = lerp(14, 60, clamp(a.strength, 0, 1)) * (sh / 1080);
  const rw = (x1 - x0) * sw; const rh = (y1 - y0) * sh;
  const nx = Math.max(1, Math.round(rw / cell)); const ny = Math.max(1, Math.round(rh / cell));
  if (!tiny || tiny.width !== nx || tiny.height !== ny) tiny = new OffscreenCanvas(nx, ny);
  const g = tiny.getContext('2d', { alpha: false })!;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(screen, x0 * sw, y0 * sh, rw, rh, 0, 0, nx, ny);
  c.imageSmoothingEnabled = a.hide !== 'pixel';
  c.imageSmoothingQuality = 'high';
  c.drawImage(tiny, 0, 0, nx, ny, px, py, pw, ph);
}
