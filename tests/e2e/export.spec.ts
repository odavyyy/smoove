import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeFixture, probeFile } from './fixture';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-e2e-'));

const CASES = [
  { name: 'h264 auto (hardware if available)', container: 'mp4', codec: 'h264', encoder: 'auto', expect: 'h264' },
  { name: 'h264 libx264', container: 'mp4', codec: 'h264', encoder: 'libx264', expect: 'h264' },
  { name: 'hevc auto', container: 'mp4', codec: 'hevc', encoder: 'auto', expect: 'hevc' },
  { name: 'av1 auto', container: 'mkv', codec: 'av1', encoder: 'auto', expect: 'av1' },
  { name: 'vp9 webm', container: 'webm', codec: 'vp9', encoder: 'libvpx-vp9', expect: 'vp9' },
  { name: 'prores mov', container: 'mov', codec: 'prores', encoder: 'prores_ks', expect: 'prores' },
  { name: 'gif', container: 'gif', codec: 'gif', encoder: 'gif', expect: 'gif' },
] as const;

test('exports a project with every codec family and verifies the files', async () => {
  const dir = makeFixture(tmp, { seconds: 4, webcam: true });
  const app = await electron.launch({ args: ['.', ...(process.env.SMOOVE_E2E_ARGS ?? '').split(' ').filter(Boolean)], env: { ...process.env, SMOOVE_E2E: '1' } });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  const results: Array<Record<string, unknown>> = [];
  for (const c of CASES) {
    const out = path.join(tmp, `out-${c.codec}-${c.encoder}.${c.container}`);
    const r = await page.evaluate(async ({ dir, out, c }) => {
      const s = window as unknown as { smoove: any };
      const { project } = await s.smoove.projects.load(dir);
      const base = await s.smoove.settings.get();
      const settings = { ...base.export, container: c.container, codec: c.codec, encoder: c.encoder, width: 1280, height: 720, fps: 30, gif: { ...base.export.gif, width: 480, fps: 10 } };
      if (c.codec === 'vp9') settings.audio = { ...settings.audio, codec: 'opus' };
      return await new Promise((resolve) => {
        const off = s.smoove.export.onProgress((p: any) => {
          if (p.phase === 'done' || p.phase === 'error' || p.phase === 'cancelled') { off(); resolve(p); }
        });
        s.smoove.export.start({ dir, edit: project.manifest.edit, settings, outPath: out }).catch((e: Error) => { off(); resolve({ phase: 'error', message: e.message }); });
      });
    }, { dir, out, c });
    const res = r as { phase: string; message?: string; encoder?: string; renderFps?: number; elapsedSec?: number; decoderHw?: string };
    expect(res.phase, `${c.name}: ${res.message ?? ''}`).toBe('done');
    const info = probeFile(out);
    results.push({ case: c.name, encoder: res.encoder, fps: res.renderFps?.toFixed(1), secs: res.elapsedSec?.toFixed(2), decoder: res.decoderHw, ...info });
    expect(info.video).toBe(c.expect);
    if (c.container !== 'gif') {
      expect(info.width).toBe(1280);
      expect(info.height).toBe(720);
      expect(info.audio).not.toBe('');
    }
    expect(Math.abs(info.duration - 4)).toBeLessThan(0.25);
  }
  fs.writeFileSync(path.join(tmp, 'results.json'), JSON.stringify(results, null, 1));
  console.log(JSON.stringify(results, null, 1));
  await app.close();
});
