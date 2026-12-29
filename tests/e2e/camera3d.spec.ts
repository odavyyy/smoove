/** 3D camera: turned on in the interface, editing on the tilted preview, and the same picture in the exported file. */
import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeFixture, ffmpegBin } from './fixture';

const FF = ['-hide_banner', '-loglevel', 'error', '-y'];

test('3D camera: tilts the preview, annotations follow the pointer, export matches', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-3d-'));
  const dir = makeFixture(root, { seconds: 6, width: 1280, height: 720 });
  const file = path.join(dir, 'project.json');
  const edit = () => JSON.parse(fs.readFileSync(file, 'utf8')).edit;
  // big still blocks: any misplacement shows, compression noise does not
  execFileSync(ffmpegBin(), [...FF, '-f', 'lavfi', '-i', "color=0x909090:s=1280x720:r=30:d=6,drawgrid=w=160:h=120:t=12:c=white", '-c:v', 'libx264', '-preset', 'veryfast', '-g', '30', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(dir, 'media/screen.mp4')]);
  const m = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete m.edit.camera3d; // a project from before this existed
  m.edit.zoom.enabled = false;
  fs.writeFileSync(file, JSON.stringify(m));

  const app = await electron.launch({ args: ['.', `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-ud-'))}`], env: { ...process.env, SMOOVE_E2E: '1' } as Record<string, string> });
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => { throw e; });
    await page.setViewportSize({ width: 1440, height: 900 });
    await app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.setIgnoreMouseEvents(true); });
    await page.evaluate((r) => (window as any).smoove.settings.update({ projectsRoot: r }), root);
    await page.reload();
    await page.click('.project');
    await expect(page.locator('.stage-canvas .loading')).toHaveCount(0, { timeout: 20000 });

    const canvas = page.locator('.stage-canvas canvas');
    const gray = (png: Buffer) => { const f = path.join(root, 'p.png'); fs.writeFileSync(f, png); return frame(f); };
    const frame = (f: string, t = 0) => execFileSync(ffmpegBin(), [...FF, '-ss', String(t), '-i', f, '-frames:v', '1', '-vf', 'scale=320:180:flags=area', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 24 });
    const diff = (a: Buffer, b: Buffer) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;

    const flat = gray(await canvas.screenshot());
    await page.click('.tabs [role=tab]:has-text("Zoom")');
    await expect(page.locator('input[aria-label="Câmera 3D"]')).not.toBeChecked();
    await page.locator('label.switch:has(input[aria-label="Câmera 3D"])').click();
    await page.click('button:has-text("Fixo")');
    const yaw = page.locator('input[type=number][aria-label="Girar para os lados (valor)"]');
    await yaw.fill('35'); await yaw.press('Tab');
    await expect.poll(() => edit().camera3d?.yaw, { timeout: 5000 }).toBe(35);
    await expect.poll(async () => diff(flat, gray(await canvas.screenshot())), { timeout: 5000 }).toBeGreaterThan(15);

    // what is grabbed stays under the pointer although the screen is tilted
    await page.click('.tabs [role=tab]:has-text("Anotações")');
    await page.click('.note-add button:has-text("Ocultar")');
    await expect(page.locator('.stage-sel')).toBeVisible();
    const box = (await canvas.boundingBox())!;
    await expect.poll(() => edit().annotations.length, { timeout: 5000 }).toBe(1);
    const start = edit().annotations[0].x;
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.72, box.y + box.height * 0.4, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => edit().annotations[0].x, { timeout: 5000 }).not.toBe(start);
    const sel = (await page.locator('.stage-sel').boundingBox())!;
    expect(Math.abs(sel.x + sel.width / 2 - (box.x + box.width * 0.72))).toBeLessThan(box.width * 0.04);
    expect(Math.abs(sel.y + sel.height / 2 - (box.y + box.height * 0.4))).toBeLessThan(box.height * 0.04);
    // and the corner handle resizes from where it is seen
    const h = (await page.locator('.stage-sel i.se').boundingBox())!;
    const before = edit().annotations[0];
    const to = { x: h.x + h.width / 2 + 40, y: h.y + h.height / 2 + 30 };
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2); await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 4 }); await page.mouse.up();
    await expect.poll(() => edit().annotations[0].w, { timeout: 5000 }).toBeGreaterThan(before.w);
    const h2 = (await page.locator('.stage-sel i.se').boundingBox())!;
    expect(Math.hypot(h2.x + h2.width / 2 - to.x, h2.y + h2.height / 2 - to.y)).toBeLessThan(6);
    if (process.env.SMOOVE_SHOTS) await page.screenshot({ path: path.join(process.env.SMOOVE_SHOTS, 'camera3d.png') });

    await page.keyboard.press('Escape');
    await page.keyboard.press('Home');
    await page.waitForTimeout(400);
    const preview = gray(await canvas.screenshot());
    const out = path.join(root, '3d.mp4');
    await page.evaluate(async ([dir, out]) => {
      const s = (window as any).smoove;
      const { project } = await s.projects.load(dir);
      const st = await s.settings.get();
      const done = new Promise<void>((res, rej) => s.export.onProgress((p: any) => { if (p.phase === 'done') res(); if (p.phase === 'error') rej(new Error(p.message)); }));
      await s.export.start({ dir, edit: project.manifest.edit, settings: { ...st.export, width: 1280, height: 720, fps: 30, encoder: 'libx264' }, outPath: out });
      await done;
    }, [dir, out] as const);
    expect(diff(preview, frame(out))).toBeLessThan(4);
  } finally { await app.close(); }
});
