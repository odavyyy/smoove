/**
 * The Apple-style cursor in a real export: a fast flick that stops dead, exported
 * with the "Fluido" look and with the classic one. Frames during the flick
 * (motion blur) and right after the stop (wobble) are saved to .shots for a look,
 * and the wobble is measured: the tilt of the cursor body (second moments of its
 * fill pixels) right after the stop vs. when settled. Fluido swings, classic does not.
 */
import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeFixture, ffmpegBin } from './fixture';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-cur-'));
const W = 1280; const H = 720;
const STOP = { x: 900, y: 360 };

/** raw RGB crop around the stop point at time t */
const CW = 400; const CH = 200;
function crop(file: string, t: number, png?: string): Buffer {
  const vf = `crop=${CW}:${CH}:${STOP.x - 300}:${STOP.y - 40}`;
  if (png) execFileSync(ffmpegBin(), ['-v', 'error', '-y', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `${vf},scale=${CW * 2}:${CH * 2}:flags=neighbor`, png]);
  return execFileSync(ffmpegBin(), ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', vf, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 24 });
}
/** principal-axis angle (degrees) and count of the pixels that pass `is` */
function tilt(rgb: Buffer, is: (r: number, g: number, b: number) => boolean): { deg: number; n: number } {
  let n = 0; let sx = 0; let sy = 0; let sxx = 0; let syy = 0; let sxy = 0;
  for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) {
    const i = (y * CW + x) * 3;
    if (!is(rgb[i], rgb[i + 1], rgb[i + 2])) continue;
    n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
  }
  const mx = sx / n; const my = sy / n;
  const a = sxx / n - mx * mx; const c = syy / n - my * my; const b = sxy / n - mx * my;
  return { deg: (0.5 * Math.atan2(2 * b, a - c) * 180) / Math.PI, n };
}
const darkFill = (r: number, g: number, b: number) => r < 50 && g < 50 && b < 50;
const whiteFill = (r: number, g: number, b: number) => r > 215 && g > 215 && b > 215;

test('Fluido cursor exports with motion blur and settle wobble', async () => {
  test.setTimeout(180_000);
  const dir = makeFixture(tmp, { seconds: 3, width: W, height: H });
  // flick right at ~2000 px/s for 0.35 s, then stop dead
  const track = [];
  for (let t = 0; t <= 3; t += 1 / 120) track.push({ t, x: STOP.x - 700 + Math.min(t, 0.35) * 2000, y: STOP.y });
  fs.writeFileSync(path.join(dir, 'tracks/cursor.json'), JSON.stringify(track));
  fs.writeFileSync(path.join(dir, 'tracks/clicks.json'), '[]');

  const app = await electron.launch({ args: ['.', ...(process.env.SMOOVE_E2E_ARGS ?? '').split(' ').filter(Boolean)], env: { ...process.env, SMOOVE_E2E: '1' } });
  // SMOOVE_E2E_BROKEN_HW_DECODE=1 reproduces GPU-less machines (CI runners, VMs): Chromium says
  // 'prefer-hardware' is supported, then the decoder fails with 'Unsupported configuration'.
  if (process.env.SMOOVE_E2E_BROKEN_HW_DECODE === '1') {
    await app.context().addInitScript(() => {
      const orig = VideoDecoder.prototype.configure;
      VideoDecoder.prototype.configure = function (cfg: VideoDecoderConfig) {
        if (cfg.hardwareAcceleration === 'prefer-hardware') {
          (globalThis as any).__brokenHwHits = ((globalThis as any).__brokenHwHits ?? 0) + 1;
          return orig.call(this, { ...cfg, codec: 'avc1.invalid' }); // fails asynchronously, like the runner
        }
        return orig.call(this, cfg);
      };
    });
  }
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  const out: Record<string, string> = {};
  for (const look of ['apple', 'classic'] as const) {
    out[look] = path.join(tmp, `cursor-${look}.mp4`);
    const r: any = await page.evaluate(async ({ dir, outPath, look }) => {
      const s = window as unknown as { smoove: any };
      const { project } = await s.smoove.projects.load(dir);
      const base = await s.smoove.settings.get();
      const edit = project.manifest.edit;
      edit.zoom.enabled = false;
      edit.canvas.padding = 0;
      edit.webcam.enabled = false;
      const looks: Record<string, object> = {
        apple: { shape: 'macos', fill: '#0d0d0f', outline: '#ffffff', outlineWidth: 2.4, smoothing: 0.72, speed: 0.9, tilt: 6, motionBlur: 0.7, wobble: 0.6 },
        classic: { shape: 'arrow', fill: '#ffffff', outline: '#111111', outlineWidth: 1.6, smoothing: 0.55, speed: 1, tilt: 0, motionBlur: 0, wobble: 0 },
      };
      Object.assign(edit.cursor, looks[look], { size: 80 });
      const settings = { ...base.export, container: 'mp4', codec: 'h264', encoder: 'libx264', width: 1280, height: 720, fps: 60, video: { ...base.export.video, quality: 90 } };
      return await new Promise((resolve) => {
        const off = s.smoove.export.onProgress((p: any) => { if (['done', 'error', 'cancelled'].includes(p.phase)) { off(); resolve(p); } });
        s.smoove.export.start({ dir, edit, settings, outPath }).catch((e: Error) => { off(); resolve({ phase: 'error', message: e.message }); });
      });
    }, { dir, outPath: out[look], look });
    expect(r.phase, r.message).toBe('done');
  }
  await app.close();

  fs.mkdirSync('.shots', { recursive: true });
  for (const [i, t] of [0.3, 0.38, 0.45, 0.62, 0.85, 2.5].entries()) {
    crop(out.apple, t, `.shots/export-cursor-apple-${i}-${t}s.png`);
    crop(out.classic, t, `.shots/export-cursor-classic-${i}-${t}s.png`);
  }
  // the cursor arrives at ~0.4 s; the swing peaks right after and settles in < 1 s
  const series = (file: string, is: typeof darkFill) => [0.45, 0.62, 2.5].map((t) => tilt(crop(file, t), is));
  const a = series(out.apple, darkFill);
  const c = series(out.classic, whiteFill);
  console.log(JSON.stringify({ apple: a, classic: c }));
  for (const x of [...a, ...c]) expect(x.n).toBeGreaterThan(300); // the cursor body is in the crop
  const swingA = Math.abs(a[0].deg - a[2].deg);
  const swingC = Math.abs(c[0].deg - c[2].deg);
  expect(swingA).toBeGreaterThan(5);   // visibly swings after the stop
  expect(swingC).toBeLessThan(1.5);    // classic: no swing
  // it swings back the other way before settling
  expect(Math.sign(a[0].deg - a[2].deg)).not.toBe(Math.sign(a[1].deg - a[2].deg));
});
