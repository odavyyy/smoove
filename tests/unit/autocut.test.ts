import { describe, expect, it } from 'vitest';
import { applyQuiet, mergeRanges, mouseActivity, quietRanges, ScreenActivity } from '@core/time/autocut';
import { totalOut } from '@core/time/timeline';
import type { Segment } from '@shared/project';

const seg = (srcStart: number, srcEnd: number, speed = 1, speedEnd?: number): Segment => ({ id: `s${srcStart}`, srcStart, srcEnd, speed, ...(speedEnd ? { speedEnd } : {}) });
const r = (start: number, end: number) => ({ start, end });
const spans = (s: Segment[]) => s.map((x) => [x.srcStart, x.srcEnd, x.speed]);

describe('quiet ranges', () => {
  it('are what is left outside speech and activity, with breathing room', () => {
    expect(quietRanges({ duration: 20, keep: [[r(2, 4)], [r(3, 6), r(14, 15)]], minQuiet: 1, padding: 0.5 })).toEqual([r(0, 1.5), r(6.5, 13.5), r(15.5, 20)]);
  });
  it('ignore short pauses', () => {
    expect(quietRanges({ duration: 10, keep: [[r(0, 4), r(4.8, 10)]], minQuiet: 0.7, padding: 0.2 })).toEqual([]);
  });
  it('merge out of order and overlapping ranges', () => {
    expect(mergeRanges([r(5, 6), r(0, 2), r(1, 3), r(6.1, 7)], 0.2)).toEqual([r(0, 3), r(5, 7)]);
  });
});

describe('applying them', () => {
  it('removes them from one segment', () => {
    expect(spans(applyQuiet([seg(0, 10)], [r(0, 1), r(4, 6), r(9, 10)]))).toEqual([[1, 4, 1], [6, 9, 1]]);
  });
  it('keeps the order, cuts and speeds the user already made, with unique ids', () => {
    const out = applyQuiet([seg(10, 20, 2), seg(0, 5)], [r(3, 4), r(12, 14)]);
    expect(spans(out)).toEqual([[10, 12, 2], [14, 20, 2], [0, 3, 1], [4, 5, 1]]);
    expect(new Set(out.map((s) => s.id)).size).toBe(4);
  });
  it('speeds up instead of removing, never slowing down what is already faster', () => {
    expect(spans(applyQuiet([seg(0, 10), seg(10, 20, 8)], [r(4, 6), r(12, 14)], 4))).toEqual([[0, 4, 1], [4, 6, 4], [6, 10, 1], [10, 12, 8], [12, 14, 8], [14, 20, 8]]);
  });
  it('a ramp keeps its speed curve around the cut', () => {
    const s = seg(0, 12, 1, 4);
    const all = applyQuiet([s], [r(5, 7)]);
    expect(all[0].speedEnd!).toBeLessThan(all[1].speed);
    expect(totalOut(all)).toBeLessThan(totalOut([s]));
    expect(all[1].speedEnd).toBeCloseTo(4);
  });
  it('is the same when applied twice, and never leaves an empty video', () => {
    const q = [r(4, 6)];
    const once = applyQuiet([seg(0, 10)], q);
    expect(spans(applyQuiet(once, q))).toEqual(spans(once));
    expect(spans(applyQuiet([seg(0, 10)], [r(0, 10)]))).toEqual([[0, 10, 1]]);
  });
});

describe('activity', () => {
  it('mouse: moves and clicks count, jitter does not', () => {
    const cursor = Array.from({ length: 1000 }, (_, i) => ({ t: i / 100, x: i > 300 && i < 400 ? i * 5 : i >= 400 ? 2000 + (i % 2) : 1500, y: 0 }));
    const a = mouseActivity(cursor, [{ t: 8, x: 0, y: 0, button: 'left', dur: 0.1 }], 1080);
    expect(a.length).toBe(2);
    expect(a[0].start).toBeGreaterThan(2.7); expect(a[0].end).toBeLessThan(4.1);
    expect(a[1]).toEqual(r(8, 8.1));
  });
  it('screen: a blinking caret is not activity, a typed letter is', () => {
    const s = new ScreenActivity(4);
    for (let i = 0; i < 60; i++) {
      const f = new Uint8Array(100).fill(200);
      if (Math.floor(i / 2) % 2) f[50] = 90;    // caret, 1 s period
      if (i >= 30) f[10] = 120;                  // a letter appears at 7.5 s
      s.push(f);
    }
    const a = s.ranges();
    expect(a[0].start).toBeCloseTo(0.25, 1); // the caret's first blink is new
    expect(a[a.length - 1].start).toBeCloseTo(7.25, 1);
    expect(a.every((x) => x.end < 1 || (x.start > 7 && x.end < 8.6))).toBe(true);
  });
});
