import { describe, it, expect } from 'vitest';
import { videoEncoderArgs, encoderInfo, encodersForCodec, audioEncoderArgs, gifFilter, even, type VideoQuality } from '@core/export/encoders';

const q = (p: Partial<VideoQuality> = {}): VideoQuality => ({ rateControl: 'quality', quality: 80, bitrateKbps: 8000, speed: 'balanced', tenBit: false, gop: 0, ...p });
const args = (id: string, p?: Partial<VideoQuality>) => videoEncoderArgs(encoderInfo(id)!, q(p), 60);
const after = (a: string[], flag: string) => a[a.indexOf(flag) + 1];

describe('encoder args', () => {
  it('x264 quality → crf, preset, profile, gop', () => {
    const a = args('libx264');
    expect(after(a, '-c:v')).toBe('libx264');
    expect(Number(after(a, '-crf'))).toBeGreaterThan(14);
    expect(Number(after(a, '-crf'))).toBeLessThan(24);
    expect(after(a, '-preset')).toBe('medium');
    expect(after(a, '-g')).toBe('120');
    expect(after(a, '-pix_fmt')).toBe('yuv420p');
  });
  it('higher quality → lower crf / cq', () => {
    expect(Number(after(args('libx264', { quality: 95 }), '-crf'))).toBeLessThan(Number(after(args('libx264', { quality: 30 }), '-crf')));
    expect(Number(after(args('h264_nvenc', { quality: 95 }), '-cq'))).toBeLessThan(Number(after(args('h264_nvenc', { quality: 30 }), '-cq')));
  });
  it('nvenc modes', () => {
    expect(after(args('h264_nvenc', { speed: 'quality' }), '-preset')).toBe('p7');
    const v = args('hevc_nvenc', { rateControl: 'vbr', bitrateKbps: 6000 });
    expect(after(v, '-b:v')).toBe('6000k');
    expect(after(v, '-maxrate')).toBe('9000k');
    expect(after(args('hevc_nvenc', { tenBit: true }), '-pix_fmt')).toBe('p010le');
    expect(after(args('hevc_nvenc', { tenBit: true }), '-profile:v')).toBe('main10');
    expect(after(args('h264_nvenc', { rateControl: 'cbr' }), '-rc')).toBe('cbr');
  });
  it('amf / qsv / mf use their own quality controls', () => {
    expect(after(args('h264_amf'), '-rc')).toBe('cqp');
    expect(args('h264_qsv')).toContain('-global_quality');
    expect(after(args('h264_qsv'), '-pix_fmt')).toBe('nv12');
    expect(after(args('h264_mf'), '-rate_control')).toBe('quality');
  });
  it('10-bit ignored for 8-bit-only encoders', () => {
    expect(after(args('h264_nvenc', { tenBit: true }), '-pix_fmt')).toBe('yuv420p');
  });
  it('prores maps quality to profile index, no gop', () => {
    const a = args('prores_ks', { quality: 90 });
    expect(after(a, '-profile:v')).toBe('3');
    expect(a).not.toContain('-g');
  });
  it('codec candidate ordering prefers hardware', () => {
    const ids = encodersForCodec('h264', 'win32').map((e) => e.id);
    expect(ids[0]).toBe('h264_nvenc');
    expect(ids[ids.length - 1]).toBe('libx264');
    expect(ids).not.toContain('h264_videotoolbox');
  });
  it('audio args per container', () => {
    expect(audioEncoderArgs({ codec: 'aac', bitrateKbps: 192, sampleRate: 48000, channels: 2 }, 'mp4')).toEqual(['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2']);
    expect(audioEncoderArgs({ codec: 'opus', bitrateKbps: 128, sampleRate: 44100, channels: 2 }, 'webm')).toContain('48000');
    expect(audioEncoderArgs({ codec: 'aac', bitrateKbps: 1, sampleRate: 1, channels: 2 }, 'gif')).toEqual(['-an']);
  });
  it('gif filter + even()', () => {
    expect(gifFilter({ fps: 15, width: 800, dither: 'bayer', loop: true })).toContain('paletteuse=dither=bayer');
    expect(even(1081)).toBe(1080);
    expect(even(1)).toBe(2);
  });
});
