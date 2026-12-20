import { describe, it, expect } from 'vitest';
import { BUILTIN_PRESETS, applyPresetToEdit, parsePreset, PresetError } from '@core/project/presets';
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
