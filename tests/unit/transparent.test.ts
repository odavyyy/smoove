import { describe, it, expect } from 'vitest';
import { buildExportArgs } from '@core/export/job';
import { encoderInfo, transparentFormat, type ExportSettings } from '@core/export/encoders';
import { placeholderArgs } from '../../src/main/capture/cursoronly';

const base: ExportSettings = {
  container: 'mp4', codec: 'h264', encoder: 'auto', width: 1920, height: 1080, fps: 60,
  video: { rateControl: 'quality', quality: 74, bitrateKbps: 12000, speed: 'balanced', tenBit: false, gop: 0 },
  audio: { codec: 'aac', bitrateKbps: 192, sampleRate: 48000, channels: 2 },
  metadata: { title: '', author: '', comment: '' },
  gif: { fps: 15, width: 800, dither: 'sierra2_4a', loop: true },
};
const job = (settings: ExportSettings) => buildExportArgs({ settings, encoder: encoderInfo('prores_ks')!, width: 1920, height: 1080, fps: 60, duration: 3, outPath: 'o', audioFiles: [{ path: 'mic.webm' }], audioGraph: { filter: 'x', outLabel: '[a]' }, appName: 'Smoove' });

describe('transparent (cursor only) export', () => {
  it('picks ProRes 4444 by default and VP9 when chosen', () => {
    expect(transparentFormat({ codec: 'h264' })).toEqual({ codec: 'prores', container: 'mov', encoder: 'prores_ks' });
    expect(transparentFormat({ codec: 'vp9' })).toEqual({ codec: 'vp9', container: 'webm', encoder: 'libvpx-vp9' });
  });
  it('ProRes keeps the alpha channel, drops audio and colour conversion', () => {
    const a = job({ ...base, transparent: true, codec: 'prores', container: 'mov' });
    expect(a.join(' ')).toContain('-pix_fmt rgba');
    expect(a.join(' ')).toContain('-c:v prores_ks -profile:v 4');
    expect(a.join(' ')).toContain('-pix_fmt yuva444p10le');
    expect(a).toContain('-an');
    expect(a).not.toContain('mic.webm');
    expect(a).not.toContain('-vf');
    expect(a.at(-1)).toBe('o');
  });
  it('VP9 uses yuva420p', () => {
    const a = job({ ...base, transparent: true, codec: 'vp9', container: 'webm' }).join(' ');
    expect(a).toContain('-c:v libvpx-vp9 -pix_fmt yuva420p');
  });
  it('a normal export is unchanged', () => {
    const a = job({ ...base, transparent: false });
    expect(a).toContain('-vf');
    expect(a).toContain('mic.webm');
  });
});

describe('mouse-only placeholder video', () => {
  it('flat colour at even size, given fps and duration', () => {
    const a = placeholderArgs(1921, 1081, 60, 12.3456, 'out.mp4').join(' ');
    expect(a).toContain(':s=1920x1080:r=60');
    expect(a).toContain('-t 12.346');
    expect(a).toContain('-g 60');
  });
});

import { clampFps } from '@shared/fps';
describe('typed frame rate', () => {
  it('rounds and keeps 1..240', () => {
    expect(clampFps('144')).toBe(144);
    expect(clampFps(119.6)).toBe(120);
    expect(clampFps(500)).toBe(240);
    expect(clampFps(0, 30)).toBe(30);
    expect(clampFps('abc', 60)).toBe(60);
    expect(clampFps(-5, 60)).toBe(60);
  });
});
