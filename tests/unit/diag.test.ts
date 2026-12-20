import { describe, it, expect } from 'vitest';
import { anonymize, formatReport, fps, type DiagData } from '@core/diag/report';

const id = { home: 'C:\\Users\\Maria Silva', user: 'Maria Silva', host: 'PC-DA-MARIA' };

describe('anonymize', () => {
  it('removes home folder in both slash styles, user and host', () => {
    const t = 'C:\\Users\\Maria Silva\\app\\ffmpeg.exe | C:/Users/Maria Silva/x | user Maria Silva on PC-DA-MARIA | c:\\users\\maria silva\\y';
    const a = anonymize(t, id);
    expect(a).not.toMatch(/maria/i);
    expect(a).toContain('<HOME>\\app\\ffmpeg.exe');
    expect(a).toContain('<HOME>/x');
    expect(a).toContain('<COMPUTADOR>');
  });
  it('does not mangle words that only contain the name', () => {
    expect(anonymize('Ana usa Anaconda', { home: 'C:\\Users\\Ana', user: 'Ana', host: 'X1' })).toBe('<USUARIO> usa Anaconda');
  });
  it('handles JSON-escaped paths', () => {
    expect(anonymize('"C:\\\\Users\\\\Maria Silva\\\\a"', id)).toBe('"<HOME>\\\\a"');
  });
});

describe('formatReport', () => {
  const data: DiagData = {
    app: { name: 'Smoove', version: '0.1.0', devBuild: true, electron: '45', chrome: '140' },
    createdAt: '2026-12-20T00:00:00Z',
    system: { os: 'Windows 11', arch: 'x64', cpu: 'CPU', cores: 16, ramGb: 32 },
    gpus: [{ name: 'AMD Radeon RX 7600', vendor: 'Advanced Micro Devices, Inc.', driver: '32.0' }],
    displays: [{ size: '1920×1080', scale: 1.25, primary: true }],
    ffmpeg: { path: 'C:\\Users\\Maria Silva\\ffmpeg.exe', version: 'ffmpeg version 6.1', hwEncoders: ['h264_amf'] },
    encoders: [
      { id: 'h264_amf', label: 'AMD AMF', codec: 'h264', vendor: 'amd', hardware: true, compiled: true, ok: true, args: ['-i', 'x'], exitCode: 0, ms: 1000, frames: 120, stderr: '', untestedNote: 'não testado em hardware AMD pelo desenvolvedor' },
      { id: 'h264_nvenc', label: 'NVIDIA NVENC', codec: 'h264', vendor: 'nvidia', hardware: true, compiled: true, ok: false, args: ['-i', 'y'], exitCode: 1, ms: 50, frames: 120, reason: 'Nenhuma GPU NVIDIA', stderr: 'Cannot load nvcuda.dll' },
      { id: 'h264_qsv', label: 'Intel', codec: 'h264', vendor: 'intel', hardware: true, compiled: false, ok: false, args: [], exitCode: null, ms: 0, frames: 0, stderr: '' },
    ],
    capture: [{ name: 'Desktop Duplication', ok: true, args: ['-f', 'lavfi'], ms: 300, stderr: '' }],
    logTail: ['log de Maria Silva'],
  };
  const r = formatReport(data, id);
  it('summarises what worked and what failed, with reasons', () => {
    expect(r).toContain('✔ h264_amf');
    expect(r).toContain('120 fps');
    expect(r).toContain('✘ h264_nvenc');
    expect(r).toContain('Nenhuma GPU NVIDIA');
    expect(r).toContain('Não incluídos neste FFmpeg: h264_qsv');
    expect(r).toContain('GPU AMD encontrada. AMF: h264_amf OK');
    expect(r).toContain('escala 125%');
    expect(r).toContain('Cannot load nvcuda.dll');
  });
  it('contains no personal data', () => {
    expect(r).not.toMatch(/maria/i);
  });
  it('fps is null for failures', () => {
    expect(fps({ ok: false, frames: 10, ms: 100 })).toBeNull();
    expect(fps({ ok: true, frames: 120, ms: 2000 })).toBe(60);
  });
});
