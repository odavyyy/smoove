/**
 * "Só o mouse": a real recording without screen capture (moves the real
 * mouse), then the transparent cursor export in ProRes 4444 and WebM VP9,
 * checked pixel by pixel: transparent background, opaque cursor where the
 * mouse really stopped.
 */
import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ffmpegBin, probeFile } from './fixture';

function rgbaAt(file: string, t: number, w: number, h: number): Buffer {
  // FFmpeg's native VP9 decoder drops the alpha channel; libvpx reads it
  const dec = file.endsWith('.webm') ? ['-c:v', 'libvpx-vp9'] : [];
  return execFileSync(ffmpegBin(), ['-v', 'error', '-ss', String(t), ...dec, '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: w * h * 4 + 1024 });
}

test('records only the mouse and exports a transparent cursor layer', async () => {
  test.setTimeout(300_000);
  const projects = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-mouse-'));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-ud-'));
  const app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`], env: { ...process.env, SMOOVE_E2E: '1' } });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.evaluate((root) => (window as any).smoove.settings.update({ projectsRoot: root }), projects);
  const info: any = await page.evaluate(() => (window as any).smoove.app.info());
  const primary = info.displays.find((d: any) => d.primary) ?? info.displays[0];
  const rec: any = await page.evaluate((id) => (window as any).smoove.rec.start({ source: { kind: 'display', displayId: id, label: 'Tela' }, fps: 30, scale: 1, backend: 'auto', name: 'mouse', cursorOnly: true }), primary.id);
  const last = [rec.rect.x + 1300, rec.rect.y + 420];
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.resolve('scripts/demo/drive.ps1'), '-Script',
    `m ${rec.rect.x + 300} ${rec.rect.y + 300} 500;w 300;c;w 300;m ${last[0]} ${last[1]} 700;w 1500`]);
  const res: any = await page.evaluate(() => (window as any).smoove.rec.stop([]));
  const sc = res.manifest.recording.screen;
  console.log(JSON.stringify({ backend: sc.backend, size: [sc.width, sc.height], duration: sc.duration }));
  expect(sc.backend).toBe('cursor-only');
  expect(sc.width).toBe(rec.rect.w - (rec.rect.w % 2));
  expect(sc.duration).toBeGreaterThan(2.5);
  expect(fs.readdirSync(path.join(res.dir, 'media'))).toEqual(['screen.mp4']);
  const clicks = JSON.parse(fs.readFileSync(path.join(res.dir, 'tracks/clicks.json'), 'utf8'));
  expect(clicks.length).toBe(1);
  // where the cursor really stopped (someone may nudge the mouse during the test)
  const track = JSON.parse(fs.readFileSync(path.join(res.dir, 'tracks/cursor.json'), 'utf8'));
  const stop = track.at(-1);

  for (const fmt of ['prores', 'vp9'] as const) {
    const out = path.join(projects, `cursor.${fmt === 'vp9' ? 'webm' : 'mov'}`);
    const r: any = await page.evaluate(async ({ dir, out, fmt }) => {
      const s = (window as any).smoove;
      const { project } = await s.projects.load(dir);
      const base = await s.settings.get();
      return await new Promise((resolve) => {
        const off = s.export.onProgress((p: any) => { if (['done', 'error', 'cancelled'].includes(p.phase)) { off(); resolve(p); } });
        s.export.start({ dir, edit: project.manifest.edit, settings: { ...base.export, transparent: true, codec: fmt, fps: 30 }, outPath: out }).catch((e: Error) => { off(); resolve({ phase: 'error', message: e.message }); });
      });
    }, { dir: res.dir, out, fmt });
    expect(r.phase, r.message).toBe('done');
    const pf = probeFile(out);
    console.log(JSON.stringify({ fmt, video: pf.video, size: [pf.width, pf.height], duration: pf.duration, audio: pf.audio }));
    expect([pf.width, pf.height]).toEqual([sc.width, sc.height]);
    expect(pf.audio).toBeFalsy();
    // last frame: transparent everywhere except the cursor, which sits where the mouse stopped
    const W = pf.width; const H = pf.height;
    const px = rgbaAt(out, Math.max(0, pf.duration - 0.4), W, H);
    let opaque = 0; let x0 = W; let y0 = H; let x1 = 0; let y1 = 0;
    for (let i = 3, k = 0; i < px.length; i += 4, k++) if (px[i] > 200) { opaque++; const x = k % W; const y = (k / W) | 0; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const tx = stop.x; const ty = stop.y;
    console.log(JSON.stringify({ fmt, opaque, bbox: [x0, y0, x1, y1], expectTip: [tx, ty] }));
    expect(opaque).toBeGreaterThan(100);
    expect(opaque).toBeLessThan(W * H * 0.01);
    expect(Math.abs(x0 - tx)).toBeLessThan(12);
    expect(Math.abs(y0 - ty)).toBeLessThan(12);
  }
  await app.close();
});
