/** Convert raw epoch-stamped input events into project tracks (screen media time, video pixels). */
import type { ClickEvent, CursorSample, MouseButton, StreamInterval } from '@shared/project';

export interface RawMoveIn { e: number; x: number; y: number }
export interface RawClickIn { e: number; x: number; y: number; button: MouseButton; up: number; double: boolean }

function inInterval(ivs: readonly StreamInterval[], e: number): StreamInterval | null {
  for (const iv of ivs) if (e >= iv.epochStart && e <= iv.epochEnd) return iv;
  return null;
}

export function buildTracks(
  moves: readonly RawMoveIn[], clicks: readonly RawClickIn[], intervals: readonly StreamInterval[],
  region: { x: number; y: number }, scale: number,
): { cursor: CursorSample[]; clicks: ClickEvent[] } {
  const cursor: CursorSample[] = [];
  const sorted = [...moves].sort((a, b) => a.e - b.e);
  // carry the last known position into the start of each interval so the
  // cursor exists from frame 0 even if the mouse didn't move yet
  for (const iv of intervals) {
    const before = sorted.filter((m) => m.e < iv.epochStart).pop();
    if (before) cursor.push({ t: iv.mediaStart, x: (before.x - region.x) * scale, y: (before.y - region.y) * scale });
    for (const m of sorted) {
      if (m.e < iv.epochStart || m.e > iv.epochEnd) continue;
      cursor.push({ t: iv.mediaStart + (m.e - iv.epochStart) / 1000, x: (m.x - region.x) * scale, y: (m.y - region.y) * scale });
    }
  }
  cursor.sort((a, b) => a.t - b.t);
  const out: ClickEvent[] = [];
  for (const c of clicks) {
    const iv = inInterval(intervals, c.e);
    if (!iv) continue;
    out.push({
      t: iv.mediaStart + (c.e - iv.epochStart) / 1000,
      x: (c.x - region.x) * scale,
      y: (c.y - region.y) * scale,
      button: c.button,
      dur: c.up > c.e ? (c.up - c.e) / 1000 : 0,
      ...(c.double ? { double: true } : {}),
    });
  }
  out.sort((a, b) => a.t - b.t);
  return { cursor, clicks: out };
}
