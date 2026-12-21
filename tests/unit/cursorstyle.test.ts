import { describe, it, expect } from 'vitest';
import { smoothCursor } from '@core/cursor/smoothing';
import { CURSOR_STYLES, applyCursorStyle, matchCursorStyle } from '@core/cursor/styles';
import { defaultEditState } from '@shared/defaults';
import { BUILTIN_PRESETS } from '@core/project/presets';

/** Flick right at ~2400 px/s for 0.5 s, then stop dead and stay still. */
function flick() {
  const raw = [];
  for (let t = 0; t <= 3; t += 1 / 120) raw.push({ t, x: 200 + Math.min(t, 0.5) * 2400, y: 500 });
  return raw;
}

describe('cursor wobble (pendulum)', () => {
  const style = { smoothing: 0.55, speed: 1 };
  it('is off at wobble 0', () => {
    const c = smoothCursor(flick(), 3, { ...style, wobble: 0 });
    expect(Math.max(...Array.from(c.swing).map(Math.abs))).toBe(0);
  });
  it('swings past and settles after the cursor stops', () => {
    const c = smoothCursor(flick(), 3, { ...style, wobble: 1 });
    const after = Array.from(c.swing.slice(Math.round(0.55 * 120)));
    const peak = Math.max(...after.map(Math.abs));
    expect(peak).toBeGreaterThan(5);
    expect(peak).toBeLessThanOrEqual(28.01);
    // it oscillates: the sign changes several times
    let flips = 0;
    for (let i = 1; i < after.length; i++) if (Math.sign(after[i]) !== Math.sign(after[i - 1]) && Math.abs(after[i]) > 0.2) flips++;
    expect(flips).toBeGreaterThanOrEqual(2);
    // and settles
    expect(Math.abs(c.swing[c.swing.length - 1])).toBeLessThan(0.5);
  });
  it('lags backwards when accelerating to the right (positive angle), swings forward when stopping', () => {
    const c = smoothCursor(flick(), 3, { ...style, wobble: 0.6 });
    const early = Math.max(...Array.from(c.swing.slice(0, 30)));
    expect(early).toBeGreaterThan(1);
    const stopWindow = Array.from(c.swing.slice(Math.round(0.5 * 120), Math.round(0.8 * 120)));
    expect(Math.min(...stopWindow)).toBeLessThan(-1);
  });
  it('never moves the tip: positions are identical with and without wobble', () => {
    const a = smoothCursor(flick(), 3, { ...style, wobble: 0 });
    const b = smoothCursor(flick(), 3, { ...style, wobble: 1 });
    expect(Array.from(b.x)).toEqual(Array.from(a.x));
    expect(Array.from(b.y)).toEqual(Array.from(a.y));
  });
  it('is deterministic', () => {
    const a = smoothCursor(flick(), 3, { ...style, wobble: 0.7 });
    const b = smoothCursor(flick(), 3, { ...style, wobble: 0.7 });
    expect(Array.from(a.swing)).toEqual(Array.from(b.swing));
  });
  it('looks the same at 4K and 1080p for the same relative motion', () => {
    const raw4k = flick().map((s) => ({ ...s, x: s.x * 2, y: s.y * 2 }));
    const hd = smoothCursor(flick(), 3, { ...style, wobble: 0.6 }, 1080);
    const uhd = smoothCursor(raw4k, 3, { ...style, wobble: 0.6 }, 2160);
    const peak = (c: typeof hd) => Math.max(...Array.from(c.swing).map(Math.abs));
    // not exact: the smoothing catch-up threshold (120 px) is in absolute pixels, so the 4K path is a bit different
    expect(Math.abs(peak(hd) - peak(uhd))).toBeLessThan(peak(hd) * 0.2);
  });
});

describe('cursor styles', () => {
  it('default cursor is the "classic" style', () => {
    expect(matchCursorStyle(defaultEditState(10).cursor)).toBe('classic');
  });
  it('applying a style matches it; changing one field makes it custom', () => {
    const c = applyCursorStyle(defaultEditState(10).cursor, 'apple');
    expect(matchCursorStyle(c)).toBe('apple');
    expect(c.shape).toBe('macos');
    expect(c.motionBlur).toBeGreaterThan(0);
    expect(c.wobble).toBeGreaterThan(0);
    expect(matchCursorStyle({ ...c, wobble: 0.1 })).toBe('custom');
    // click effects and sound are not touched
    expect(c.clickLeft).toEqual(defaultEditState(10).cursor.clickLeft);
  });
  it('every style is unique', () => {
    const ids = CURSOR_STYLES.map((s) => matchCursorStyle(applyCursorStyle(defaultEditState(1).cursor, s.id)));
    expect(ids).toEqual(CURSOR_STYLES.map((s) => s.id));
  });
  it('the Apple project preset carries the Apple cursor', () => {
    const p = BUILTIN_PRESETS.find((x) => x.id === 'builtin-apple')!;
    expect(p.edit?.cursor?.shape).toBe('macos');
  });
});
