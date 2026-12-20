/** Smoke test of the PACKAGED app (npm run pack; SMOOVE_EXE=path/to/Smoove.exe). */
import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeFixture, probeFile } from './fixture';

test.skip(!process.env.SMOOVE_EXE, 'set SMOOVE_EXE to a packaged Smoove.exe');

test('packaged app: ffmpeg, models, hook, export', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-pkg-'));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-ud-'));
  const dir = makeFixture(root, { seconds: 3, webcam: true });
  const app = await electron.launch({ executablePath: process.env.SMOOVE_EXE!, args: [`--user-data-dir=${userData}`] });
  const page = await app.firstWindow();
  await page.waitForSelector('.rail');
  const info: any = await page.evaluate(() => (window as any).smoove.app.info());
  console.log(JSON.stringify({ ffmpeg: info.ffmpeg, hook: info.hook, vision: info.vision.available }));
  expect(info.ffmpeg?.source).toBe('bundled');
  expect(info.ffmpeg.path).toContain('app.asar.unpacked');
  expect(info.vision.available).toBe(true);
  expect(info.hook).toBe(true);
  const out = path.join(root, 'pkg.mp4');
  const r: any = await page.evaluate(async ({ dir, out }) => {
    const s = (window as any).smoove;
    const { project } = await s.projects.load(dir);
    const base = await s.settings.get();
    const edit = { ...project.manifest.edit, webcam: { ...project.manifest.edit.webcam, background: { ...project.manifest.edit.webcam.background, mode: 'blur' } } };
    return await new Promise((resolve) => {
      const off = s.export.onProgress((p: any) => { if (['done', 'error', 'cancelled'].includes(p.phase)) { off(); resolve(p); } });
      s.export.start({ dir, edit, settings: { ...base.export, width: 1280, height: 720, fps: 30 }, outPath: out }).catch((e: Error) => { off(); resolve({ phase: 'error', message: e.message }); });
    });
  }, { dir, out });
  expect(r.phase, r.message).toBe('done');
  expect(probeFile(out).video).toBe('h264');
  await app.close();
});
