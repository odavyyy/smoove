/**
 * Annotations: text, arrows, boxes, spotlights and hidden areas. They live in
 * SOURCE time and normalized screen coordinates, so they survive cuts, speed
 * changes and any output format, and follow the zoom.
 */
import type { Annotation, AnnotationKind } from '@shared/project';
import { clamp } from './math/easing';

export const MIN_SIZE = 0.01;
const FADE = 0.2;

/** New annotation centred on `at`; `span` is the visible part of the screen (0..1 per axis). */
export function newAnnotation(kind: AnnotationKind, t: number, duration: number, at: { x: number; y: number }, span: { x: number; y: number }): Annotation {
  const len = Math.min(3, duration);
  const start = clamp(t, 0, Math.max(0, duration - len));
  const size = { text: [0, 0], arrow: [0.18, 0.18], box: [0.3, 0.3], highlight: [0.36, 0.36], blur: [0.3, 0.14] }[kind];
  const w = size[0] * span.x; const h = size[1] * span.y;
  const a: Annotation = {
    id: `an-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, kind,
    // something to hide is usually there all the time: showing it by accident is the costly mistake
    start: kind === 'blur' ? 0 : start, end: kind === 'blur' ? duration : start + len,
    x: at.x - w / 2, y: at.y - h / 2, w, h,
    text: kind === 'text' ? 'Escreva aqui' : '', size: Math.round(clamp(54 * span.y, 24, 54)),
    color: kind === 'blur' ? '#111318' : '#7CF2C2', thickness: 8, filled: true,
    strength: 0.6, hide: 'blur',
  };
  return moveBy(a, 0, 0);
}

/**
 * `frame` = duration of one frame of the recording. A recorded frame stays on
 * screen until the next one, so at the exact limits of the range the picture
 * may be from just outside it: hidden areas reach a little further on both sides.
 */
export function visibleAt(a: Annotation, t: number, frame = 1 / 30): boolean {
  const pad = a.kind === 'blur' ? Math.max(0.1, 1.5 * frame) : 0;
  return t >= a.start - pad && t <= a.end + pad;
}

/** 0..1: fades in and out inside its own range. Hidden areas never fade: they must cover from the first frame. */
export function opacityAt(a: Annotation, t: number, frame?: number): number {
  if (!visibleAt(a, t, frame)) return 0;
  if (a.kind === 'blur') return 1;
  const f = Math.min(FADE, (a.end - a.start) / 2);
  return f <= 0 ? 1 : clamp(Math.min(a.start <= 0 ? 1 : (t - a.start) / f, (a.end - t) / f), 0, 1);
}

/** Left/top/right/bottom of the area (arrows may point in any direction). */
export function edges(a: Annotation): { x0: number; y0: number; x1: number; y1: number } {
  return { x0: Math.min(a.x, a.x + a.w), y0: Math.min(a.y, a.y + a.h), x1: Math.max(a.x, a.x + a.w), y1: Math.max(a.y, a.y + a.h) };
}

/** Moves without leaving the screen. */
export function moveBy(a: Annotation, dx: number, dy: number): Annotation {
  const e = edges(a);
  const fit = (lo: number, hi: number, d: number) => (hi - lo >= 1 ? -lo : clamp(d, -lo, 1 - hi));
  return { ...a, x: a.x + fit(e.x0, e.x1, dx), y: a.y + fit(e.y0, e.y1, dy) };
}

export type Corner = 'nw' | 'ne' | 'sw' | 'se';
/** Drags one corner to (x, y); the opposite one stays. Arrows: 'nw' is the tail and 'se' the tip. */
export function resizeTo(a: Annotation, corner: Corner, x: number, y: number): Annotation {
  x = clamp(x, 0, 1); y = clamp(y, 0, 1);
  if (a.kind === 'arrow') return corner === 'nw' ? { ...a, x, y, w: a.x + a.w - x, h: a.y + a.h - y } : { ...a, w: x - a.x, h: y - a.y };
  const e = edges(a);
  if (corner[1] === 'w') e.x0 = Math.min(x, e.x1 - MIN_SIZE); else e.x1 = Math.max(x, e.x0 + MIN_SIZE);
  if (corner[0] === 'n') e.y0 = Math.min(y, e.y1 - MIN_SIZE); else e.y1 = Math.max(y, e.y0 + MIN_SIZE);
  return { ...a, x: e.x0, y: e.y0, w: e.x1 - e.x0, h: e.y1 - e.y0 };
}

/** Lane per annotation so overlapping ones do not cover each other on the timeline. */
export function lanes(list: readonly Annotation[]): { lane: Map<string, number>; count: number } {
  const ends: number[] = [];
  const lane = new Map<string, number>();
  for (const a of [...list].sort((p, q) => p.start - q.start)) {
    let i = ends.findIndex((e) => e <= a.start);
    if (i < 0) i = ends.length;
    ends[i] = a.end;
    lane.set(a.id, i);
  }
  return { lane, count: Math.max(1, ends.length) };
}

const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && isFinite(v) ? clamp(v, lo, hi) : d);
/** Reads annotations from a project file: broken entries are dropped, missing values filled in. */
export function readAnnotations(raw: unknown, duration: number): Annotation[] {
  if (!Array.isArray(raw)) return [];
  const out: Annotation[] = [];
  for (const r of raw as Array<Partial<Annotation> | null>) {
    if (!r || typeof r.id !== 'string' || !['text', 'arrow', 'box', 'highlight', 'blur'].includes(r.kind as string)) continue;
    const d = newAnnotation(r.kind!, 0, duration, { x: 0.5, y: 0.5 }, { x: 1, y: 1 });
    const start = num(r.start, d.start, 0, duration);
    out.push({
      ...d, id: r.id, start, end: num(r.end, d.end, start, Math.max(start, duration)),
      x: num(r.x, d.x, 0, 1), y: num(r.y, d.y, 0, 1), w: num(r.w, d.w, -1, 1), h: num(r.h, d.h, -1, 1),
      text: typeof r.text === 'string' ? r.text : d.text, size: num(r.size, d.size, 4, 640), color: typeof r.color === 'string' ? r.color : d.color,
      thickness: num(r.thickness, d.thickness, 1, 100), filled: r.filled !== false, strength: num(r.strength, d.strength, 0, 1),
      hide: r.hide === 'pixel' || r.hide === 'solid' ? r.hide : 'blur',
    });
  }
  return out;
}
