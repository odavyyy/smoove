import { describe, it, expect } from 'vitest';
import { BUILTIN_PRESETS, applyPresetToEdit, parsePreset, PresetError, presetFromEdit, presetNamed } from '@core/project/presets';
import { normalizeManifest, deepMerge, ManifestError } from '@core/project/manifest';
import { defaultEditState } from '@shared/defaults';

describe('presets', () => {
  it('apply merges deeply and never touches segments', () => {
    const e = defaultEditState(10);
    e.segments.push({ id: 'x', srcStart: 1, srcEnd: 2, speed: 2 });
    const p = BUILTIN_PRESETS.find((x) => x.id === 'builtin-webcam')!;
    const out = applyPresetToEdit(e, p);
    expect(out.webcam.faceTracking.enabled).toBe(true);
    expect(out.webcam.border.enabled).toBe(e.webcam.border.enabled); // untouched sibling kept
    expect(out.segments).toBe(e.segments);
  });
  it('round-trips through JSON export/import and strips project-specific data', () => {
    const json = JSON.stringify({ ...BUILTIN_PRESETS[0], edit: { ...BUILTIN_PRESETS[0].edit, segments: [{}], zoom: { manual: [{}] } } });
    const p = parsePreset(JSON.parse(json));
    expect(p.name).toBe(BUILTIN_PRESETS[0].name);
    expect((p.edit as Record<string, unknown>).segments).toBeUndefined();
    expect((p.edit!.zoom as Record<string, unknown>).manual).toBeUndefined();
  });
  it('rejects foreign files with a clear reason', () => {
    expect(() => parsePreset({ kind: 'other' })).toThrow(PresetError);
    expect(() => parsePreset({ kind: 'smoove-preset', version: 9, name: 'x' })).toThrow(/Versão/);
  });
});

describe('manifest', () => {
  it('deepMerge ignores type-mismatched values', () => {
    const out = deepMerge({ a: 1, b: { c: 'x' } }, { a: 'oops', b: { c: 'y' } });
    expect(out).toEqual({ a: 1, b: { c: 'y' } });
  });
  it('back-fills missing edit settings', () => {
    const m = normalizeManifest({ schema: 1, recording: { screen: { file: 'media/screen.mp4', duration: 12 } }, edit: { cursor: { size: 50 } } });
    expect(m.edit.cursor.size).toBe(50);
    expect(m.edit.zoom.motion.enabled).toBe(true);
    expect(m.edit.segments[0].srcEnd).toBe(12);
  });
  it('rejects newer schema and broken files', () => {
    expect(() => normalizeManifest({ schema: 99, recording: { screen: { file: 'a' } } })).toThrow(ManifestError);
    expect(() => normalizeManifest({ schema: 1 })).toThrow(/tela/);
  });
});

describe('presetFromEdit (save from the editor)', () => {
  it('keeps the look, drops cuts and manual zooms, round-trips through parsePreset', () => {
    const e = defaultEditState(30);
    e.cursor.size = 55;
    e.canvas.background.colors[0] = '#123456';
    e.zoom.manual.push({ id: 'k', t: 1, duration: 2, x: 0.5, y: 0.5, zoom: 2, easing: 'linear', transitionIn: 0.5, transitionOut: 0.5, followCursor: false });
    const p = presetFromEdit(e, '  Meu   estilo ', []);
    expect(p.name).toBe('Meu estilo');
    expect(p.edit?.cursor?.size).toBe(55);
    expect((p.edit as Record<string, unknown>).segments).toBeUndefined();
    expect((p.edit?.zoom as Record<string, unknown>).manual).toBeUndefined();
    // the project being edited is untouched
    expect(e.zoom.manual).toHaveLength(1);
    const back = parsePreset(JSON.parse(JSON.stringify(p)));
    const applied = applyPresetToEdit(defaultEditState(10), back);
    expect(applied.cursor.size).toBe(55);
    expect(applied.canvas.background.colors[0]).toBe('#123456');
    expect(applied.segments).toEqual(defaultEditState(10).segments);
  });
  it('same name (any case) replaces the user preset; built-ins are never replaced', () => {
    const e = defaultEditState(5);
    const mine = presetFromEdit(e, 'Tutorial', []);
    const builtin = { ...mine, id: 'builtin-x', name: 'Tutorial', builtIn: true };
    expect(presetNamed([builtin], 'tutorial')).toBeUndefined();
    expect(presetFromEdit(e, 'Tutorial', [builtin]).id).not.toBe('builtin-x');
    expect(presetFromEdit(e, 'TUTORIAL', [builtin, mine]).id).toBe(mine.id);
  });
  it('needs a name', () => {
    expect(() => presetFromEdit(defaultEditState(5), '   ', [])).toThrow(/nome/);
  });
});
