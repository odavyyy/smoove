import { describe, it, expect } from 'vitest';
import { newAnnotation, moveBy, resizeTo, opacityAt, lanes, readAnnotations, edges } from '@core/annotations';
import { normalizeManifest } from '@core/project/manifest';
import { applyPresetToEdit, parsePreset, presetFromEdit, BUILTIN_PRESETS } from '@core/project/presets';
import { defaultEditState } from '@shared/defaults';

const all = { x: 1, y: 1 }; const mid = { x: 0.5, y: 0.5 };

describe('annotations', () => {
  it('starts at the playhead, inside the recording; hidden areas cover all of it', () => {
    const a = newAnnotation('box', 9.5, 10, mid, all);
    expect([a.start, a.end]).toEqual([7, 10]);
    const b = newAnnotation('blur', 5, 10, mid, all);
    expect([b.start, b.end]).toEqual([0, 10]);
    const short = newAnnotation('text', 0.5, 1, mid, all);
    expect([short.start, short.end]).toEqual([0, 1]);
  });
  it('is created inside the screen even at its corner', () => {
    const e = edges(newAnnotation('box', 0, 10, { x: 0, y: 1 }, all));
    expect(e.x0).toBeCloseTo(0); expect(e.y1).toBeCloseTo(1);
  });
  it('moves without leaving the screen or changing size', () => {
    const a = { ...newAnnotation('arrow', 0, 10, mid, all), x: 0.8, w: -0.2, y: 0.5, h: 0.1 };
    const m = moveBy(a, 5, -5);
    expect(edges(m)).toEqual({ x0: 0.8, x1: 1, y0: 0, y1: expect.closeTo(0.1) as unknown as number });
    expect([m.w, m.h]).toEqual([a.w, a.h]);
  });
  it('resizing keeps the opposite corner and never turns inside out', () => {
    const a = { ...newAnnotation('box', 0, 10, mid, all), x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
    const r = resizeTo(a, 'nw', 0.9, 0.1);
    expect(r.x + r.w).toBeCloseTo(0.6); expect(r.w).toBeGreaterThan(0);
    expect(r.y).toBeCloseTo(0.1); expect(r.h).toBeCloseTo(0.5);
  });
  it('fades, except hidden areas, which cover from the first to the last instant', () => {
    const box = { ...newAnnotation('box', 2, 10, mid, all), start: 2, end: 5 };
    expect(opacityAt(box, 2)).toBe(0); expect(opacityAt(box, 3)).toBe(1); expect(opacityAt(box, 5.1)).toBe(0);
    const hide = { ...newAnnotation('blur', 2, 10, mid, all), start: 2, end: 5 };
    for (const t of [2, 2.01, 5]) expect(opacityAt(hide, t)).toBe(1);
    // the frame shown at the limits may come from just outside the range
    for (const t of [1.95, 5.05]) expect(opacityAt(hide, t)).toBe(1);
    expect(opacityAt(hide, 1.8, 0.2)).toBe(1);
    for (const t of [1.5, 5.5]) expect(opacityAt(hide, t)).toBe(0);
  });
  it('gives overlapping annotations their own row', () => {
    const mk = (id: string, start: number, end: number) => ({ ...newAnnotation('box', 0, 10, mid, all), id, start, end });
    const l = lanes([mk('a', 0, 10), mk('b', 1, 3), mk('c', 3, 5)]);
    expect(l.count).toBe(2); expect(l.lane.get('b')).toBe(l.lane.get('c')); expect(l.lane.get('a')).not.toBe(l.lane.get('b'));
  });
  it('reads damaged project data without failing', () => {
    const ok = newAnnotation('text', 1, 10, mid, all);
    const r = readAnnotations([null, { id: 1 }, { id: 'x', kind: 'nope' }, { ...ok, start: NaN, x: 'a' }, { id: 'y', kind: 'blur', start: 4, end: 2 }], 10);
    expect(r).toHaveLength(2);
    expect(Object.values(r[0]).every((v) => typeof v !== 'number' || isFinite(v))).toBe(true);
    expect(r[1].end).toBeGreaterThanOrEqual(r[1].start);
    expect(readAnnotations('x', 10)).toEqual([]);
  });
  it('projects from older versions open with none, and keep the framing they had', () => {
    const e = defaultEditState(10) as unknown as Record<string, any>;
    delete e.annotations; delete e.canvas.fit;
    const m = normalizeManifest({ schema: 1, recording: { screen: { file: 'a', duration: 10 } }, edit: e });
    expect(m.edit.annotations).toEqual([]); expect(m.edit.canvas.fit).toBe('contain');
  });
  it('never travels in presets', () => {
    const e = defaultEditState(10);
    e.annotations = [newAnnotation('text', 1, 10, mid, all)];
    expect(presetFromEdit(e, 'x', []).edit).not.toHaveProperty('annotations');
    expect(parsePreset({ kind: 'smoove-preset', version: 1, name: 'x', edit: { annotations: [1] } }).edit).not.toHaveProperty('annotations');
    for (const p of BUILTIN_PRESETS) expect(applyPresetToEdit(e, p).annotations).toBe(e.annotations);
  });
});
