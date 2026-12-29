import { describe, expect, it } from 'vitest';
import { AutoQuality, LEVELS, parseQuality } from '../../src/core/preview/quality';
import { pickEncoder, type ProbeReport } from '../../src/main/ffmpeg/probe';

describe('automatic preview quality', () => {
  it('stays at full quality when playback keeps up', () => {
    const q = new AutoQuality();
    for (let i = 0; i < 10; i++) expect(q.sample(58)).toBe(false);
    expect(q.level).toBe(0);
  });
  it('goes down until playback is smooth', () => {
    const q = new AutoQuality();
    q.sample(20); q.sample(32); q.sample(52);
    expect(q.level).toBe(2);
    q.sample(55); q.sample(30);
    expect(q.level).toBeGreaterThanOrEqual(2);
  });
  it('goes back up when fewer pixels do not help (slow disk or decoding)', () => {
    const q = new AutoQuality();
    q.sample(20);
    expect(q.level).toBe(1);
    expect(q.sample(20.5)).toBe(true);
    expect(q.level).toBe(0);
    expect(q.sample(15)).toBe(false);
  });
  it('never leaves the list of levels', () => {
    const q = new AutoQuality();
    for (let f = 1; f < 40; f += 4) q.sample(f);
    expect(q.level).toBeLessThan(LEVELS.length);
    expect(parseQuality('x')).toBe('auto');
  });
});

describe('encoder choice with the video card turned off', () => {
  const enc = (id: string, hardware: boolean, works = true) => ({ id, codec: 'h264', label: id, vendor: 'x', hardware, compiled: true, works, tenBit: false, ms: 1 });
  const report = (...encoders: unknown[]) => ({ encoders } as unknown as ProbeReport);
  it('prefers the CPU, but still respects an explicit choice', () => {
    const r = report(enc('h264_nvenc', true), enc('libx264', false));
    expect(pickEncoder(r, 'h264', 'auto')?.id).toBe('h264_nvenc');
    expect(pickEncoder(r, 'h264', 'auto', false)?.id).toBe('libx264');
    expect(pickEncoder(r, 'h264', 'h264_nvenc', false)?.id).toBe('h264_nvenc');
    expect(pickEncoder(report(enc('h264_nvenc', true)), 'h264', 'auto', false)?.id).toBe('h264_nvenc');
  });
});
