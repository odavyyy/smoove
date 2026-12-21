/**
 * High frame rates: records a fullscreen page that changes colour on every
 * display refresh and counts how many *different* frames each fps really
 * captured (ddagrab does not deliver every new frame above 60 fps: the
 * numbers are logged and quoted in the app's hint), then exports at 240 fps. Shows a fullscreen window for a few seconds. Run on purpose:
 *   SMOOVE_HIGH_FPS=1 npx playwright test high-fps
 */
import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ffmpegBin, probeFile } from './fixture';

test('captures distinct frames up to the display refresh rate', async () => {
  test.setTimeout(300_000);
  const projects = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-hfps-'));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-ud-'));
  const app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`], env: { ...process.env, SMOOVE_E2E: '1' } });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.evaluate((root) => (window as any).smoove.settings.update({ projectsRoot: root }), projects);
  const info: any = await page.evaluate(() => (window as any).smoove.app.info());
  const primary = info.displays.find((d: any) => d.primary) ?? info.displays[0];
  const scene = await electron.launch({ args: [path.resolve('scripts/demo/main.cjs'), path.resolve('tests/e2e/fps-page.html')], env: { ...process.env } as Record<string, string> });
  await (await scene.firstWindow()).waitForTimeout(1500);
  const report: any[] = [];
  for (const fps of (process.env.SMOOVE_FPS_LIST ?? '60,120,144,240').split(',').map(Number)) {
    await page.evaluate((id_fps) => (window as any).smoove.rec.start({ source: { kind: 'display', displayId: id_fps[0], label: 'Tela' }, fps: id_fps[1], scale: 1, backend: 'auto', name: `fps${id_fps[1]}` }), [primary.id, fps]);
    await page.waitForTimeout(3500);
    const res: any = await page.evaluate(() => (window as any).smoove.rec.stop([]));
    const file = path.join(res.dir, res.manifest.recording.screen.file);
    const pf = probeFile(file);
    // 1×1 pixel per frame: count frames that differ from the previous one
    const raw = execFileSync(ffmpegBin(), ['-v', 'error', '-i', file, '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 64 << 20 });
    let frames = 0; let distinct = 0;
    for (let i = 0; i + 2 < raw.length; i += 3, frames++) if (i === 0 || Math.abs(raw[i] - raw[i - 3]) + Math.abs(raw[i + 1] - raw[i - 2]) + Math.abs(raw[i + 2] - raw[i - 1]) > 6) distinct++;
    const dur = res.manifest.recording.screen.duration;
    report.push({ fps, encoder: res.manifest.recording.screen.encoder, duration: +dur.toFixed(2), frames, perSec: +(frames / dur).toFixed(1), distinctPerSec: +(distinct / dur).toFixed(1), container: pf.video });
  }
  await scene.close();

  // export the last take at 240 fps: every frame is rendered (cursor, zoom)
  const last = fs.readdirSync(projects).map((d) => path.join(projects, d)).filter((d) => fs.existsSync(path.join(d, 'project.json'))).sort().at(-1)!;
  const out = path.join(projects, 'out240.mp4');
  const r: any = await page.evaluate(async ({ dir, out }) => {
    const s = (window as any).smoove;
    const { project } = await s.projects.load(dir);
    const base = await s.settings.get();
    return await new Promise((resolve) => {
      const off = s.export.onProgress((p: any) => { if (['done', 'error', 'cancelled'].includes(p.phase)) { off(); resolve(p); } });
      s.export.start({ dir, edit: project.manifest.edit, settings: { ...base.export, container: 'mp4', codec: 'h264', width: 1920, height: 1080, fps: 240 }, outPath: out }).catch((e: Error) => { off(); resolve({ phase: 'error', message: e.message }); });
    });
  }, { dir: last, out });
  expect(r.phase, r.message).toBe('done');
  const frames = execFileSync(ffmpegBin(), ['-v', 'error', '-i', out, '-vf', 'scale=2:2', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 24 }).length / 4;
  const pf = probeFile(out);
  console.log(JSON.stringify({ export240: { frames, duration: pf.duration, fps: +(frames / pf.duration).toFixed(1), encoder: r.encoder, renderFps: r.renderFps } }));
  expect(frames / pf.duration).toBeGreaterThan(235);
  await app.close();
  console.log(JSON.stringify({ displayHz: primary.refreshRate, report }, null, 1));
  for (const r of report) {
    expect(r.perSec).toBeGreaterThan(r.fps * 0.9); // the file has the requested rate
    expect(r.distinctPerSec).toBeGreaterThan(Math.min(r.fps, 60) * 0.9); // at least 60 really new frames per second
  }
});
