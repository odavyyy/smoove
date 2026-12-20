import { describe, it, expect } from 'vitest';
import { smoothCursor, cursorAt, pressAt } from '@core/cursor/smoothing';

describe('cursor smoothing', () => {
  const raw = [{ t: 0, x: 0, y: 0 }, { t: 1, x: 0, y: 0 }, { t: 1.01, x: 1000, y: 0 }, { t: 3, x: 1000, y: 0 }];
  it('smoothing 0 tracks raw closely', () => {
    const c = smoothCursor(raw, 3, { smoothing: 0, speed: 1 });
    expect(cursorAt(c, 1.2, 'linear')!.x).toBeGreaterThan(990);
  });
  it('higher smoothing lags more but still settles', () => {
    const a = smoothCursor(raw, 3, { smoothing: 0.2, speed: 1 });
    const b = smoothCursor(raw, 3, { smoothing: 0.9, speed: 1 });
    expect(cursorAt(b, 1.05, 'linear')!.x).toBeLessThan(cursorAt(a, 1.05, 'linear')!.x);
    expect(cursorAt(b, 2.9, 'catmull')!.x).toBeGreaterThan(995);
  });
  it('tracks idle time', () => {
    const c = smoothCursor(raw, 3, { smoothing: 0.5, speed: 1 });
    expect(cursorAt(c, 0.9, 'linear')!.idle).toBeGreaterThan(0.8);
    expect(cursorAt(c, 1.02, 'linear')!.idle).toBeLessThan(0.05);
  });
  it('returns null without data', () => {
    expect(cursorAt(smoothCursor([], 3, { smoothing: 0.5, speed: 1 }), 1, 'linear')).toBeNull();
  });
  it('press envelope', () => {
    const clicks = [{ t: 1, x: 0, y: 0, button: 'left' as const, dur: 0.3 }];
    expect(pressAt(clicks, 0.9)).toBe(0);
    expect(pressAt(clicks, 1.2)).toBe(1);
    expect(pressAt(clicks, 2)).toBe(0);
  });
});
