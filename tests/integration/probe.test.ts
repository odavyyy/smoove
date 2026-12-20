import { describe, it, expect } from 'vitest';
import { resolveFfmpeg } from '../../src/main/ffmpeg/path';
import { probeEncoders, pickEncoder } from '../../src/main/ffmpeg/probe';

describe('encoder probe (real FFmpeg)', () => {
  it('tests every catalog encoder and reports a reason for failures', async () => {
    const ff = await resolveFfmpeg(process.env.SMOOVE_FFMPEG);
    expect(ff).not.toBeNull();
    const rep = await probeEncoders(ff!.path, 'test');
    (await import('node:fs')).writeFileSync(process.env.PROBE_OUT ?? 'probe-report.json', JSON.stringify({ ff, ...rep }, null, 1));
    expect(rep.encoders.find((e) => e.id === 'libx264')?.works).toBe(true);
    for (const e of rep.encoders) if (!e.works) expect(e.reason).toBeTruthy();
    expect(pickEncoder(rep, 'h264', 'auto')).not.toBeNull();
  });
});
