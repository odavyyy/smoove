import { describe, it, expect } from 'vitest';
import {
  segOutDur, totalOut, outputToSource, sourceToOutputs, splitAt, localSrcOffset, localOutOffset,
  removeSegment, moveSegment, setSpeed, speedAt, clipToOutput,
} from '@core/time/timeline';
import type { Segment } from '@shared/project';

const seg = (srcStart: number, srcEnd: number, speed = 1, speedEnd?: number): Segment => ({ id: `${srcStart}`, srcStart, srcEnd, speed, speedEnd });

describe('timeline', () => {
  it('constant speed durations', () => {
    expect(segOutDur(seg(0, 10, 2))).toBeCloseTo(5);
    expect(totalOut([seg(0, 10), seg(10, 20, 2)])).toBeCloseTo(15);
  });

  it('maps output → source across segments', () => {
    const s = [seg(0, 10), seg(20, 30, 2)];
    expect(outputToSource(s, 5).srcTime).toBeCloseTo(5);
    expect(outputToSource(s, 12).srcTime).toBeCloseTo(24);
    expect(outputToSource(s, 12).index).toBe(1);
  });

  it('speed ramp: duration, endpoints and inverse are consistent', () => {
    const r = seg(0, 10, 1, 3); // avg speed 2 → 5 s
    expect(segOutDur(r)).toBeCloseTo(5);
    expect(localSrcOffset(r, 0)).toBeCloseTo(0);
    expect(localSrcOffset(r, 5)).toBeCloseTo(10);
    expect(speedAt(r, 0)).toBeCloseTo(1);
    expect(speedAt(r, 5)).toBeCloseTo(3);
    for (const u of [0.5, 2, 7.3, 9.9]) expect(localSrcOffset(r, localOutOffset(r, u))).toBeCloseTo(u, 6);
  });

  it('sourceToOutputs finds every appearance (duplicates/reorder)', () => {
    const s = [seg(0, 10), seg(5, 15)];
    expect(sourceToOutputs(s, 7)).toEqual([7, 12]);
    expect(sourceToOutputs(s, 20)).toEqual([]);
  });

  it('split keeps total duration, ramps split continuously', () => {
    const s = [seg(0, 10, 1, 3)];
    const before = totalOut(s);
    const out = splitAt(s, 2);
    expect(out).toHaveLength(2);
    expect(totalOut(out)).toBeCloseTo(before, 6);
    expect(out[0].speedEnd).toBeCloseTo(out[1].speed, 6);
    // refuses to split near an edge
    expect(splitAt(s, 0.01)).toHaveLength(1);
  });

  it('remove / move / setSpeed are immutable', () => {
    const s = [seg(0, 1), seg(1, 2), seg(2, 3)];
    expect(removeSegment(s, 1).map((x) => x.srcStart)).toEqual([0, 2]);
    expect(removeSegment([seg(0, 1)], 0)).toHaveLength(1);
    expect(moveSegment(s, 0, 2).map((x) => x.srcStart)).toEqual([1, 2, 0]);
    const sp = setSpeed(s, 0, 4);
    expect(sp[0].speed).toBe(4);
    expect(s[0].speed).toBe(1);
  });
});

describe('clipToOutput (partial export)', () => {
  it('keeps the duration and the source times of a ramp cut in the middle', () => {
    const s = [seg(0, 4), seg(4, 16, 1, 4), seg(16, 20, 2)];
    const total = totalOut(s);
    const [a, b] = [5, total - 0.5];
    const c = clipToOutput(s, a, b);
    expect(totalOut(c)).toBeCloseTo(b - a, 6);
    for (let t = 0; t < b - a; t += 0.21) expect(outputToSource(c, t).srcTime).toBeCloseTo(outputToSource(s, a + t).srcTime, 6);
  });
  it('drops segments outside the range', () => {
    expect(clipToOutput([seg(0, 4), seg(4, 8)], 1, 3)).toEqual([{ ...seg(1, 3), id: '0' }]);
  });
});
