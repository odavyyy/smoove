import { describe, expect, it } from 'vitest';
import { defaultEditState } from '@shared/defaults';
import { migrateLook, normalizeManifest } from '@core/project/manifest';
import { parsePreset } from '@core/project/presets';
import { CANVAS, CURSOR, CLICKS, ZOOM, WEBCAM, AUDIO } from '../../src/renderer/app/panels';
import { getPath } from '../../src/renderer/app/store';

const all = [...CANVAS, ...CURSOR, ...CLICKS, ...ZOOM, ...WEBCAM, ...AUDIO];

describe('inspector schemas', () => {
  const edit = defaultEditState(10);
  it('every control points at a real setting, and sliders contain its default', () => {
    for (const s of all) {
      if (s.toggle) expect(typeof getPath(edit, s.toggle), s.toggle).toBe('boolean');
      for (const c of s.controls) {
        if (c.kind === 'custom') continue;
        const v = getPath(edit, c.path);
        expect(v, c.path).not.toBeUndefined();
        if (c.kind === 'slider') {
          const shown = Number(v) * (c.scale ?? 1);
          expect(shown, c.path).toBeGreaterThanOrEqual(c.min);
          expect(shown, c.path).toBeLessThanOrEqual(c.max);
        }
        if (c.kind === 'select' || c.kind === 'segmented') expect(c.options.map((o) => o[0]), c.path).toContain(String(v));
      }
    }
  });
});

describe('settings saved by 0.1.1', () => {
  const old = { cursor: { clickLeft: { size: 80 }, clickRight: { size: 1 }, sound: { preset: 'mechanical' } } };
  it('fixes click sizes saved without the percent scale and replaces removed sounds', () => {
    const m = migrateLook(structuredClone(old)) as any;
    expect(m.cursor.clickLeft.size).toBeCloseTo(0.8);
    expect(m.cursor.clickRight.size).toBe(1);
    expect(m.cursor.sound.preset).toBe('mouse');
    expect((migrateLook({ cursor: { sound: { preset: 'tactile' } } }) as any).cursor.sound.preset).toBe('trackpad');
    expect((migrateLook({ cursor: { sound: { preset: 'pop' } } }) as any).cursor.sound.preset).toBe('pop');
    expect(migrateLook(undefined)).toBeUndefined();
  });
  it('applies to projects and to presets', () => {
    const p = normalizeManifest({ schema: 1, recording: { screen: { file: 'a.mp4', duration: 5 } }, edit: structuredClone(old) });
    expect(p.edit.cursor.clickLeft.size).toBeCloseTo(0.8);
    const pr = parsePreset({ kind: 'smoove-preset', version: 1, name: 'x', edit: structuredClone(old) });
    expect(pr.edit!.cursor!.sound!.preset).toBe('mouse');
  });
});
