/**
 * Direct manipulation on the preview: click to select an annotation or the
 * webcam, drag to move, drag a handle to resize. Everything goes through the
 * store, so a drag is one undo step and the inspector follows along.
 */
import { h } from './ui';
import type { EditorStore } from './store';
import type { Player, StageView } from './player';
import type { TimelineSel } from './timeline';
import type { Annotation } from '@shared/project';
import { applyMat } from '@core/camera/pose3d';
import { edges, moveBy, resizeTo, visibleAt, type Corner } from '@core/annotations';
import { toFlat } from '../render/compositor';
import { drawOrder, textBox } from '../render/annotations';
import { clamp } from '@core/math/easing';

interface Box { x: number; y: number; w: number; h: number }
type Hit = { kind: 'annotation'; id: string } | { kind: 'webcam'; id: null };
interface Opts { sel: () => TimelineSel; select: (s: TimelineSel) => void; editText: () => void }

export class StageOverlay {
  readonly el = h('div.stage-sel', { hidden: true, 'aria-hidden': 'true' });
  private measure = new OffscreenCanvas(1, 1).getContext('2d')!;
  private handles: Record<Corner, HTMLElement>;

  constructor(private store: EditorStore, private player: Player, private opts: Opts) {
    const mk = (c: Corner) => { const x = h('i', { class: c }); x.addEventListener('pointerdown', (e) => this.startResize(e, c, x)); return x; };
    this.handles = { nw: mk('nw'), ne: mk('ne'), sw: mk('sw'), se: mk('se') };
    this.el.append(...Object.values(this.handles));
    const cv = player.canvas;
    cv.addEventListener('pointerdown', (e) => this.startMove(e));
    cv.addEventListener('pointermove', (e) => { if (!e.buttons) cv.style.cursor = !player.playing && this.hit(e.offsetX, e.offsetY) ? 'move' : ''; });
    cv.addEventListener('dblclick', () => { if (this.selected()?.kind === 'text') this.opts.editText(); });
  }

  private selected(): Annotation | undefined {
    const s = this.opts.sel();
    return s.kind === 'annotation' ? this.store.edit.annotations.find((a) => a.id === s.id) : undefined;
  }
  /** CSS px of the preview per canvas px. */
  private css(v: StageView): number { return this.player.canvas.clientWidth / v.W; }

  /** Box in canvas px. */
  private boxOf(a: Annotation, v: StageView): Box {
    if (a.kind === 'text') return textBox(this.measure, a, v);
    const e = edges(a);
    return { x: v.dx + e.x0 * v.dw, y: v.dy + e.y0 * v.dh, w: (e.x1 - e.x0) * v.dw, h: (e.y1 - e.y0) * v.dh };
  }

  private hit(cssX: number, cssY: number): Hit | null {
    const v = this.player.view();
    if (!v) return null;
    const k = this.css(v);
    let x = cssX / k; let y = cssY / k;
    const inside = (b: Box, m = 0) => x >= b.x - m && x <= b.x + b.w + m && y >= b.y - m && y <= b.y + b.h + m;
    if (v.bubble && inside(v.bubble)) return { kind: 'webcam', id: null };
    const flat = toFlat(v, x, y);
    if (!flat) return null;
    ({ x, y } = flat);
    if (!inside(v.tilt ? { x: v.dx, y: v.dy, w: v.dw, h: v.dh } : v.card)) return null;
    for (const a of drawOrder(this.store.edit.annotations).reverse()) {
      if (!visibleAt(a, v.t, v.frame)) continue;
      if (a.kind === 'arrow') {
        const ax = v.dx + a.x * v.dw; const ay = v.dy + a.y * v.dh; const bx = a.w * v.dw; const by = a.h * v.dh;
        const u = clamp(((x - ax) * bx + (y - ay) * by) / Math.max(1, bx * bx + by * by), 0, 1);
        if (Math.hypot(x - ax - u * bx, y - ay - u * by) < Math.max(8 / k, a.thickness * v.unit * 1.5)) return { kind: 'annotation', id: a.id };
      } else if (inside(this.boxOf(a, v))) return { kind: 'annotation', id: a.id };
    }
    return null;
  }

  private startMove(e: PointerEvent): void {
    if (e.button !== 0 || this.player.playing) return;
    const v = this.player.view();
    const hit = this.hit(e.offsetX, e.offsetY);
    const cur = this.opts.sel();
    if (!v || !hit) { if (cur.kind === 'annotation' || cur.kind === 'webcam') this.opts.select({ kind: null, id: null }); return; }
    const k = this.css(v);
    const from = structuredClone(this.store.edit.annotations.find((a) => a.id === hit.id));
    // the bubble may be held inside the frame by its size: start from where it is drawn
    const wc = v.bubble && { x: (v.bubble.x + v.bubble.w / 2) / v.W, y: (v.bubble.y + v.bubble.h / 2) / v.H, hw: v.bubble.w / 2 / v.W, hh: v.bubble.h / 2 / v.H };
    // with a manual zoom selected a plain click still means "zoom here"
    const pick = () => { if (cur.kind !== hit.kind || cur.id !== hit.id) this.opts.select(hit); };
    if (cur.kind !== 'keyframe') pick();
    const start = { x: e.offsetX / k, y: e.offsetY / k };
    this.drag(e, this.player.canvas, pick, (dx, dy) => this.store.update((ed) => {
      if (hit.kind === 'webcam') { if (wc) { ed.webcam.x = clamp(wc.x + dx / k / v.W, wc.hw, 1 - wc.hw); ed.webcam.y = clamp(wc.y + dy / k / v.H, wc.hh, 1 - wc.hh); } return; }
      const i = ed.annotations.findIndex((a) => a.id === hit.id);
      const d = this.flatDelta(v, start, dx / k, dy / k);
      if (i >= 0 && from && d) { const m = moveBy(from, d.x / v.dw, d.y / v.dh); ed.annotations[i].x = m.x; ed.annotations[i].y = m.y; }
    }, true));
  }

  private startResize(e: PointerEvent, corner: Corner, el: HTMLElement): void {
    if (e.button !== 0) return;
    e.stopPropagation();
    const v = this.player.view();
    if (!v) return;
    const k = this.css(v);
    const from = structuredClone(this.selected());
    const b = from ? this.boxOf(from, v) : v.bubble;
    if (!b) return;
    const size0 = this.store.edit.webcam.size;
    const cx = b.x + b.w / 2; const cy = b.y + b.h / 2;
    const tail = from?.kind === 'arrow' && corner === 'nw';
    const px = from?.kind === 'arrow' ? v.dx + (from.x + (tail ? 0 : from.w)) * v.dw : corner[1] === 'w' ? b.x : b.x + b.w;
    const py = from?.kind === 'arrow' ? v.dy + (from.y + (tail ? 0 : from.h)) * v.dh : corner[0] === 'n' ? b.y : b.y + b.h;
    // the handle as seen on screen: a drag is measured from there
    const seen = from && v.tilt ? applyMat(v.tilt.toCanvas, (px - v.dx) / v.dw, (py - v.dy) / v.dh) : { x: px, y: py };
    if (!seen) return;
    this.drag(e, el, () => undefined, (dx, dy) => this.store.update((ed) => {
      const d = from ? this.flatDelta(v, seen, dx / k, dy / k) : { x: dx / k, y: dy / k };
      if (!d) return;
      const x = px + d.x; const y = py + d.y;
      const grow = Math.max(0.05, Math.hypot(x - cx, y - cy) / Math.max(1, Math.hypot(px - cx, py - cy)));
      if (!from) { ed.webcam.size = clamp(size0 * grow, 0.08, 0.8); return; }
      const i = ed.annotations.findIndex((a) => a.id === from.id);
      if (i < 0) return;
      if (from.kind === 'text') ed.annotations[i].size = Math.round(clamp(from.size * grow, 12, 300));
      else Object.assign(ed.annotations[i], resizeTo(from, corner, (x - v.dx) / v.dw, (y - v.dy) / v.dh));
    }, true));
  }

  /** A pointer movement in canvas px, measured on the recorded screen (they differ when it is tilted). */
  private flatDelta(v: StageView, from: { x: number; y: number }, dx: number, dy: number): { x: number; y: number } | null {
    const a = toFlat(v, from.x, from.y); const b = toFlat(v, from.x + dx, from.y + dy);
    return a && b && { x: b.x - a.x, y: b.y - a.y };
  }

  private drag(e: PointerEvent, el: HTMLElement, onStart: () => void, onMove: (dx: number, dy: number) => void): void {
    const x0 = e.clientX; const y0 = e.clientY;
    let moved = false;
    el.setPointerCapture(e.pointerId);
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
      if (!moved) { moved = true; onStart(); }
      onMove(ev.clientX - x0, ev.clientY - y0);
    };
    const end = () => {
      el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end);
      if (moved) this.store.commit();
    };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  /** Puts the outline over the selected item in the frame on screen. */
  update(): void {
    const v = this.player.playing ? null : this.player.view();
    const a = this.selected();
    const b = !v ? null : a ? (visibleAt(a, v.t, v.frame) ? this.boxOf(a, v) : null) : this.opts.sel().kind === 'webcam' ? v.bubble : null;
    this.el.hidden = !b;
    if (!b || !v) return;
    const cv = this.player.canvas;
    const k = this.css(v);
    this.el.style.cssText = `left:${cv.offsetLeft + b.x * k}px;top:${cv.offsetTop + b.y * k}px;width:${b.w * k}px;height:${b.h * k}px${a && v.tilt ? tiltCss(v, b, k) : ''}`;
    const arrow = a?.kind === 'arrow';
    this.el.classList.toggle('line', arrow);
    this.handles.ne.hidden = this.handles.sw.hidden = arrow;
    const put = (el: HTMLElement, x: number, y: number) => { el.style.left = `${x * 100}%`; el.style.top = `${y * 100}%`; };
    const fx = arrow && a!.w < 0; const fy = arrow && a!.h < 0;
    put(this.handles.nw, fx ? 1 : 0, fy ? 1 : 0); put(this.handles.se, fx ? 0 : 1, fy ? 0 : 1);
    put(this.handles.ne, 1, 0); put(this.handles.sw, 0, 1);
  }
}

/** Lays the outline (placed flat) over the tilted screen: flat canvas px → 0..1 → tilted canvas px, in CSS px. */
function tiltCss(v: StageView, b: Box, k: number): string {
  const m = v.tilt!.toCanvas;
  const col = (r: number) => { const a = m[r * 3] / v.dw; const c = m[r * 3 + 1] / v.dh; return [a, c, m[r * 3 + 2] - a * v.dx - c * v.dy]; };
  const [X, Y, Z] = [col(0), col(1), col(2)];
  const e = [X[0], Y[0], 0, Z[0] / k, X[1], Y[1], 0, Z[1] / k, 0, 0, 1, 0, X[2] * k, Y[2] * k, 0, Z[2]];
  return `;transform-origin:${-b.x * k}px ${-b.y * k}px;transform:matrix3d(${e.map((n) => n.toFixed(10)).join(',')})`;
}
