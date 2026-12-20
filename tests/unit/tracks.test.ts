import { describe, it, expect } from 'vitest';
import { buildTracks } from '@core/capture/tracks';
import { intervalsFromMarks } from '@core/time/clock';

describe('input → tracks', () => {
  const ivs = intervalsFromMarks([{ start: 1000, end: 3000 }, { start: 6000, end: 7000 }]);
  it('maps epochs through pauses, offsets by region, scales, and drops paused events', () => {
    const { cursor, clicks } = buildTracks(
      [{ e: 900, x: 110, y: 120 }, { e: 2000, x: 200, y: 300 }, { e: 4000, x: 999, y: 999 }, { e: 6500, x: 300, y: 400 }],
      [{ e: 2500, x: 150, y: 160, button: 'left', up: 2700, double: false }, { e: 4500, x: 1, y: 1, button: 'right', up: 0, double: false }],
      ivs, { x: 100, y: 100 }, 0.5,
    );
    expect(cursor[0]).toEqual({ t: 0, x: 5, y: 10 });       // carried-in position
    expect(cursor).toContainEqual({ t: 1, x: 50, y: 100 });
    expect(cursor.some((c) => c.x === (999 - 100) * 0.5)).toBe(true); // carried into 2nd interval start
    expect(cursor).toContainEqual({ t: 2.5, x: 100, y: 150 });
    expect(clicks).toHaveLength(1);
    expect(clicks[0].t).toBeCloseTo(1.5);
    expect(clicks[0].dur).toBeCloseTo(0.2);
  });
});
