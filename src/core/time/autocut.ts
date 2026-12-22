/**
 * Automatic cuts: finds the stretches where nothing happens (nobody speaks, the
 * screen does not change, the mouse is still) and removes or speeds them up.
 * Pure functions; the result is an ordinary segment list, so it can be undone
 * and edited by hand like any other cut.
 */
import type { ClickEvent, CursorSample, Segment } from '@shared/project';
import { localOutOffset, newSegmentId, speedAt } from './timeline';

export interface Range { start: number; end: number }

/** Sorts ranges and joins the ones that overlap or are at most `gap` seconds apart. */
export function mergeRanges(ranges: readonly Range[], gap = 0): Range[] {
  const out: Range[] = [];
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end + gap) last.end = Math.max(last.end, r.end);
    else if (r.end > r.start) out.push({ start: r.start, end: r.end });
  }
  return out;
}

/** When the mouse moved or was pressed. `size`: screen height in the cursor's units. */
export function mouseActivity(cursor: readonly CursorSample[], clicks: readonly ClickEvent[], size: number): Range[] {
  const eps = Math.max(1, size * 0.003); // a nudge of the desk is not a movement
  const out: Range[] = [];
  let ref = cursor[0];
  for (const c of cursor) {
    if (Math.hypot(c.x - ref.x, c.y - ref.y) <= eps) continue;
    out.push({ start: Math.max(ref.t, c.t - 0.25), end: c.t });
    ref = c;
  }
  for (const c of clicks) out.push({ start: c.t, end: c.t + Math.max(0.05, c.dur) });
  return mergeRanges(out, 0.3);
}

export interface QuietOptions {
  duration: number;
  /** What must be kept. A stretch is quiet when it is outside all of them. */
  keep: ReadonlyArray<readonly Range[]>;
  /** Shorter pauses stay as they are (s). */
  minQuiet: number;
  /** Breathing room left before and after what is kept (s). */
  padding: number;
}

export function quietRanges(o: QuietOptions): Range[] {
  const busy = mergeRanges(o.keep.flat());
  const out: Range[] = [];
  let at = 0;
  const add = (start: number, end: number) => { if (end - start >= Math.max(0.1, o.minQuiet)) out.push({ start, end }); };
  for (const b of busy) {
    add(at === 0 ? 0 : at + o.padding, b.start - o.padding);
    at = Math.max(at, b.end);
  }
  add(at === 0 ? 0 : at + o.padding, o.duration);
  return out;
}

/** The part of a segment between two source times; a ramp keeps its speed at both ends. */
function pieceOf(s: Segment, a: number, b: number): Segment {
  const p: Segment = { ...s, srcStart: a, srcEnd: b };
  if (s.speedEnd !== undefined) {
    p.speed = speedAt(s, localOutOffset(s, a - s.srcStart));
    p.speedEnd = speedAt(s, localOutOffset(s, b - s.srcStart));
  }
  return p;
}

/**
 * Applies the quiet ranges (source time) to the current edit. The user's own
 * cuts, order and speeds stay: each segment is only divided where a quiet range
 * crosses it. `speed` undefined removes the quiet parts; otherwise they play at
 * least that fast. Returns the list unchanged if nothing would be left.
 */
export function applyQuiet(segs: readonly Segment[], quiet: readonly Range[], speed?: number): Segment[] {
  const out: Segment[] = [];
  const MIN = 0.05;
  for (const s of segs) {
    const parts: Array<Range & { quiet: boolean }> = [];
    let at = s.srcStart;
    for (const q of quiet) {
      const a = Math.max(q.start, s.srcStart);
      const b = Math.min(q.end, s.srcEnd);
      if (b - a < MIN) continue;
      if (a - at >= MIN) parts.push({ start: at, end: a, quiet: false });
      // a sliver too short to be a segment of its own goes with the quiet part
      parts.push({ start: a - at >= MIN ? a : at, end: b, quiet: true });
      at = b;
    }
    if (s.srcEnd - at >= MIN) parts.push({ start: at, end: s.srcEnd, quiet: false });
    else if (parts.length) parts[parts.length - 1].end = s.srcEnd;
    if (!parts.some((p) => p.quiet)) { out.push({ ...s }); continue; }
    let first = true;
    for (const p of parts) {
      if (p.quiet && speed === undefined) continue;
      const piece = pieceOf(s, p.start, p.end);
      if (p.quiet) { piece.speed = Math.max(speed!, s.speed, s.speedEnd ?? 0); delete piece.speedEnd; }
      if (!first) piece.id = newSegmentId();
      first = false;
      out.push(piece);
    }
  }
  return out.length ? out : segs.map((s) => ({ ...s }));
}

/**
 * Detects changes on the recorded screen from small grayscale frames. A frame
 * counts as a change only if it differs from every frame of the last couple of
 * seconds, so a blinking text caret (which alternates between two pictures) is
 * not activity, while a single typed letter is.
 */
export class ScreenActivity {
  private past: Uint8Array[] = [];
  private n = 0;
  private marks: Range[] = [];
  constructor(private rate: number, private threshold = 14, private memory = Math.ceil(rate * 2)) {}

  push(frame: Uint8Array): void {
    const t = this.n++ / this.rate;
    if (this.past.length && this.past.every((p) => this.differs(p, frame))) this.marks.push({ start: Math.max(0, t - 1 / this.rate), end: t });
    this.past.unshift(frame);
    if (this.past.length > this.memory) this.past.pop();
  }
  private differs(a: Uint8Array, b: Uint8Array): boolean {
    for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; if (d > this.threshold || d < -this.threshold) return true; }
    return false;
  }
  ranges(): Range[] { return mergeRanges(this.marks, 0.3); }
}
