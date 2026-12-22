/** The GPU path (NV12) must give the same picture as the CPU path (RGBA → FFmpeg), only faster. */
import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeFixture, ffmpegBin, probeFile } from './fixture';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-gpu-'));

async function exportAll(dir: string, tag: string, env: Record<string, string>, sizes: Array<[number, number]>): Promise<string[]> {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-ud-'));
  const app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`], env: { ...process.env, SMOOVE_E2E: '1', SMOOVE_VERBOSE: '1', ...env } as Record<string, string> });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  const files: string[] = [];
  for (const [width, height] of sizes) {
    const out = path.join(root, `${tag}-${width}.mp4`);
    await page.evaluate(async ([dir, out, width, height]) => {
      const s = (window as any).smoove;
      const { project } = await s.projects.load(dir);
      const st = await s.settings.get();
      const done = new Promise<void>((res, rej) => s.export.onProgress((p: any) => { if (p.phase === 'done') res(); if (p.phase === 'error') rej(new Error(p.message)); }));
      await s.export.start({ dir, edit: project.manifest.edit, settings: { ...st.export, width, height, fps: 30, encoder: 'libx264', video: { ...st.export.video, quality: 100, speed: 'fast' } }, outPath: out });
      await done;
    }, [dir, out, width, height] as const);
    files.push(out);
  }
  await app.close();
  const logs = path.join(userData, 'logs');
  const log = fs.readdirSync(logs).map((f) => fs.readFileSync(path.join(logs, f), 'utf8')).join('');
  test.info().annotations.push({ type: tag, description: /frames: [^"\n]*/.exec(log)?.[0] ?? 'no log' });
  if (tag === 'cpu') expect(log).toContain('frames: rgba');
  return files;
}

test('GPU and CPU exports show the same picture', async () => {
  const dir = makeFixture(root, { seconds: 2, webcam: true });
  // 1366 is not a multiple of 4: rows are padded on the GPU and unpadded on the way out
  const sizes: Array<[number, number]> = [[1920, 1080], [1366, 768]];
  const [gpu, cpu] = await Promise.all([exportAll(dir, 'gpu', {}, sizes), exportAll(dir, 'cpu', { SMOOVE_NO_GPU_READBACK: '1' }, sizes)]);
  for (let i = 0; i < sizes.length; i++) {
    const [a, b] = [probeFile(gpu[i]), probeFile(cpu[i])];
    expect([a.width, a.height, a.duration]).toEqual([b.width, b.height, b.duration]);
    const r = spawnSync(ffmpegBin(), ['-hide_banner', '-i', gpu[i], '-i', cpu[i], '-lavfi', 'psnr', '-f', 'null', '-'], { encoding: 'utf8' });
    const m = /PSNR y:([\d.inf]+) u:([\d.inf]+) v:([\d.inf]+)/.exec(r.stderr)!;
    console.log(sizes[i].join('x'), m[0], test.info().annotations.map((x) => `${x.type}: ${x.description}`).join(' | '));
    const db = m.slice(1, 4).map((x) => (x === 'inf' ? 99 : Number(x)));
    expect(db[0]).toBeGreaterThan(42);
    expect(Math.min(db[1], db[2])).toBeGreaterThan(36);
  }
});
