/** Editing features used through the interface and checked in the exported file. */
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeFixture, ffmpegBin, probeFile } from './fixture';

const FF = ['-hide_banner', '-loglevel', 'error', '-y'];
const SHOTS = process.env.SMOOVE_SHOTS;
let running: ElectronApplication | null = null;
test.afterEach(async () => { await running?.close().catch(() => undefined); running = null; });

const open = (seconds: number, change: (m: any, dir: string) => void) => openWith({}, seconds, change);
async function openWith(fixture: { webcam?: boolean }, seconds: number, change: (m: any, dir: string) => void): Promise<{ page: Page; dir: string; root: string }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-edit-'));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-ud-'));
  const dir = makeFixture(root, { seconds, width: 1280, height: 720, ...fixture });
  const file = path.join(dir, 'project.json');
  const m = JSON.parse(fs.readFileSync(file, 'utf8'));
  change(m, dir);
  fs.writeFileSync(file, JSON.stringify(m));
  const app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`], env: { ...process.env, SMOOVE_E2E: '1' } as Record<string, string> });
  running = app;
  const page = await app.firstWindow();
  page.on('pageerror', (e) => { throw e; });
  await page.setViewportSize({ width: 1440, height: 900 });
  await app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.setIgnoreMouseEvents(true); });
  await page.evaluate((r) => (window as any).smoove.settings.update({ projectsRoot: r }), root);
  await page.reload();
  await page.click('.project');
  await expect(page.locator('.stage-canvas .loading')).toHaveCount(0, { timeout: 20000 });
  return { page, dir, root };
}
const tab = (page: Page, name: string) => page.click(`.tabs [role=tab]:has-text("${name}")`);
const editOf = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8')).edit;
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

async function exportTo(page: Page, dir: string, out: string, settings: Record<string, unknown> = {}): Promise<void> {
  await page.evaluate(async ([dir, out, extra]) => {
    const s = (window as any).smoove;
    const { project } = await s.projects.load(dir);
    const st = await s.settings.get();
    const done = new Promise<void>((res, rej) => s.export.onProgress((p: any) => { if (p.phase === 'done') res(); if (p.phase === 'error') rej(new Error(p.message)); }));
    await s.export.start({ dir, edit: project.manifest.edit, settings: { ...st.export, width: 1280, height: 720, fps: 30, encoder: 'libx264', ...(extra as object) }, outPath: out });
    await done;
  }, [dir, out, settings] as const);
}

test('automatic cuts: pauses go away, silent typing stays', async () => {
  // 20 s: voice at 0–3 and 12–14, typing without voice at 6–8, a caret blinking all the time, mouse still
  const { page, dir, root } = await open(20, (m, dir) => {
    m.edit.zoom.enabled = false;
    fs.writeFileSync(path.join(dir, 'tracks/cursor.json'), JSON.stringify([{ t: 0, x: 300, y: 300 }, { t: 20, x: 300, y: 300 }]));
    fs.writeFileSync(path.join(dir, 'tracks/clicks.json'), '[]');
    const typed = Array.from({ length: 10 }, (_, i) => `drawbox=x=${200 + i * 12}:y=200:w=8:h=12:color=0x202020:t=fill:enable='gte(t,${6 + i * 0.2})'`).join(',');
    execFileSync(ffmpegBin(), [...FF, '-f', 'lavfi', '-i', 'color=0xE8E8E8:s=1280x720:r=30:d=20', '-vf', `${typed},drawbox=x=400:y=400:w=2:h=18:color=black:t=fill:enable='lt(mod(t,1),0.5)'`, '-c:v', 'libx264', '-preset', 'veryfast', '-g', '60', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(dir, 'media/screen.mp4')]);
    execFileSync(ffmpegBin(), [...FF, '-f', 'lavfi', '-i', `aevalsrc='(${[1, 2, 3, 4, 5, 6].map((k) => `${(0.3 / k).toFixed(3)}*sin(2*PI*${140 * k}*t)`).join('+')})*(0.55+0.45*sin(2*PI*4*t))*(lt(t,3)+between(t,12,14))+0.0005*(random(0)-0.5)':s=48000:d=20`, '-c:a', 'libopus', path.join(dir, 'media/mic.webm')]);
  });
  await tab(page, 'Cortes');
  await expect(page.locator('.cut-summary')).toContainText('pausas, marcadas', { timeout: 30000 });
  await expect(page.locator('.tl-quiet')).not.toHaveCount(0);
  await expect(page.locator('canvas.tl-wave')).toHaveCount(1);
  await shot(page, 'cuts');
  const before = editOf(dir).segments.length;
  await page.click('button:has-text("Remover"):has-text("pausas")');
  await expect.poll(() => editOf(dir).segments.length, { timeout: 5000 }).toBeGreaterThan(before);
  const segs: Array<{ srcStart: number; srcEnd: number }> = editOf(dir).segments;
  const shown = (t: number) => segs.some((s) => t >= s.srcStart && t <= s.srcEnd);
  for (const t of [1, 2.5, 6.2, 7, 7.7, 13]) expect(shown(t), `t=${t} stays`).toBe(true);
  for (const t of [4.5, 10, 17]) expect(shown(t), `t=${t} is cut`).toBe(false);
  const total = segs.reduce((a, s) => a + s.srcEnd - s.srcStart, 0);
  expect(total).toBeGreaterThan(7); expect(total).toBeLessThan(10);

  const out = path.join(root, 'cut.mp4');
  await exportTo(page, dir, out);
  expect(Math.abs(probeFile(out).duration - total)).toBeLessThan(0.15);

  // one undo brings everything back; speeding up keeps every moment
  await page.keyboard.press('Control+z');
  await expect.poll(() => editOf(dir).segments.length, { timeout: 5000 }).toBe(before);
  await page.click('button:has-text("Acelerar")');
  await page.click('button:has-text("Acelerar"):has-text("pausas")');
  await expect.poll(() => editOf(dir).segments.some((s: any) => s.speed === 4), { timeout: 5000 }).toBe(true);
  expect(editOf(dir).segments.reduce((a: number, s: any) => a + s.srcEnd - s.srcStart, 0)).toBeCloseTo(20, 1);
  await page.click('button:has-text("Restaurar a gravação inteira")');
  await expect.poll(() => editOf(dir).segments.length, { timeout: 5000 }).toBe(1);
});

/** One frame of a video as gray pixels of a w×h image. */
function gray(file: string, t: number, w = 1280, h = 720): Buffer {
  return execFileSync(ffmpegBin(), ['-hide_banner', '-loglevel', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `scale=${w}:${h}`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 26 });
}
/** Mean absolute difference between neighbouring pixels: high for text and fine detail. */
function detail(g: Buffer, x0: number, y0: number, x1: number, y1: number, w = 1280): number {
  let s = 0; let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1 - 1; x++) { s += Math.abs(g[y * w + x] - g[y * w + x + 1]); n++; }
  return s / n;
}

test('annotations: added, dragged on the preview, undone and exported; hidden areas stay hidden', async () => {
  const { page, dir, root } = await open(6, (m, dir) => {
    m.edit.zoom.enabled = false; m.edit.canvas.padding = 0; m.edit.canvas.radius = 0; m.edit.cursor.visible = false;
    for (const k of ['clickLeft', 'clickRight', 'clickMiddle']) m.edit.cursor[k].effect = 'none';
    // fine black and white stripes everywhere: anything not covered has a lot of detail
    execFileSync(ffmpegBin(), [...FF, '-f', 'lavfi', '-i', "nullsrc=s=1280x720:r=30:d=6,format=gray,geq=lum='if(lt(mod(X,8),4),20,235)'", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-g', '30', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(dir, 'media/screen.mp4')]);
  });
  const canvas = page.locator('.stage-canvas canvas');
  const box = (await canvas.boundingBox())!;
  const drag = async (fx: number, fy: number, tx: number, ty: number) => {
    await page.mouse.move(box.x + fx * box.width, box.y + fy * box.height);
    await page.mouse.down();
    await page.mouse.move(box.x + tx * box.width, box.y + ty * box.height, { steps: 5 });
    await page.mouse.up();
  };
  await tab(page, 'Anotações');
  await page.click('.note-add button:has-text("Ocultar")');
  await expect(page.locator('.stage-sel')).toBeVisible();
  await drag(0.5, 0.5, 0.25, 0.3);
  await expect.poll(() => editOf(dir).annotations[0]?.x, { timeout: 5000 }).toBeLessThan(0.15);
  // the corner handle resizes; the other corner stays
  const h = (await page.locator('.stage-sel i.se').boundingBox())!;
  const a0 = editOf(dir).annotations[0];
  await page.mouse.move(h.x + 6, h.y + 6); await page.mouse.down();
  await page.mouse.move(h.x + 6 + box.width * 0.1, h.y + 6 + box.height * 0.1, { steps: 4 }); await page.mouse.up();
  await expect.poll(() => editOf(dir).annotations[0].w, { timeout: 5000 }).toBeCloseTo(a0.w + 0.1, 1);
  const hidden = editOf(dir).annotations[0];
  expect(hidden.x).toBeCloseTo(a0.x, 3);

  await page.click('.note-add button:has-text("Texto")');
  await page.keyboard.type('Clique aqui');
  await drag(0.5, 0.5, 0.75, 0.75);
  await expect.poll(() => editOf(dir).annotations.length, { timeout: 5000 }).toBe(2);
  await expect.poll(() => editOf(dir).annotations[1].text, { timeout: 5000 }).toBe('Clique aqui');
  await expect.poll(() => editOf(dir).annotations[1].x, { timeout: 5000 }).toBeCloseTo(0.75, 1);
  await page.click('.note-add button:has-text("Seta")');
  await expect(page.locator('.tl-note')).toHaveCount(3);
  await shot(page, 'notes');
  await page.keyboard.press('Delete');
  await expect(page.locator('.tl-note')).toHaveCount(2);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.tl-note')).toHaveCount(3);
  await expect.poll(() => editOf(dir).annotations.length, { timeout: 5000 }).toBe(3);

  const out = path.join(root, 'notes.mp4');
  await exportTo(page, dir, out);
  const at = (a: any) => [Math.ceil(a.x * 1280) + 4, Math.ceil(a.y * 720) + 4, Math.floor((a.x + a.w) * 1280) - 4, Math.floor((a.y + a.h) * 720) - 4] as const;
  for (const t of [0, 3, 5.9]) {
    const g = gray(out, t);
    expect(detail(g, ...at(hidden)), `hidden at ${t}`).toBeLessThan(2);
    expect(detail(g, 700, 60, 900, 160), `rest at ${t}`).toBeGreaterThan(20);
  }
});

test('hidden area with a range set between two frames: no frame of the secret is exported', async () => {
  // striped only between 1.0 s and 2.0 s; the hidden range starts and ends between frames of that part
  const { page, dir, root } = await open(4, (m, dir) => {
    m.edit.zoom.enabled = false; m.edit.canvas.padding = 0; m.edit.canvas.radius = 0; m.edit.cursor.visible = false;
    for (const k of ['clickLeft', 'clickRight', 'clickMiddle']) m.edit.cursor[k].effect = 'none';
    m.edit.annotations = [{ id: 'b', kind: 'blur', start: 1.02, end: 1.98, x: 0, y: 0, w: 1, h: 1, color: '#111318', text: '', size: 54, thickness: 8, filled: true, strength: 0.6, hide: 'blur' }];
    execFileSync(ffmpegBin(), [...FF, '-f', 'lavfi', '-i', "nullsrc=s=1280x720:r=30:d=4,format=gray,geq=lum='if(between(T,0.999,1.97)*lt(mod(X,8),4),20,235)'", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-g', '30', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(dir, 'media/screen.mp4')]);
  });
  const out = path.join(root, 'edges.mp4');
  await exportTo(page, dir, out, { fps: 60 });
  const raw = execFileSync(ffmpegBin(), ['-hide_banner', '-loglevel', 'error', '-i', out, '-vf', 'crop=1280:4:0:300', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 28 });
  const n = raw.length / (1280 * 4);
  expect(n).toBeGreaterThan(230);
  for (let f = 0; f < n; f++) expect(detail(raw.subarray(f * 5120, (f + 1) * 5120), 0, 0, 1280, 4), `frame ${f}`).toBeLessThan(2);
});

test('vertical format filled by the recording follows the cursor', async () => {
  // a white square goes with the cursor across the whole screen
  const { page, dir, root } = await open(6, (m, dir) => {
    m.edit.zoom.enabled = false; m.edit.cursor.visible = false;
    Object.assign(m.edit.canvas, { aspect: '9:16', padding: 0, radius: 0 });
    for (const k of ['clickLeft', 'clickRight', 'clickMiddle']) m.edit.cursor[k].effect = 'none';
    const cur = []; for (let t = 0; t <= 6; t += 1 / 60) cur.push({ t, x: 100 + t * 180, y: 360 });
    fs.writeFileSync(path.join(dir, 'tracks/cursor.json'), JSON.stringify(cur));
    execFileSync(ffmpegBin(), [...FF, '-f', 'lavfi', '-i', 'color=0x303030:s=1280x720:r=30:d=6', '-f', 'lavfi', '-i', 'color=white:s=40x40:r=30:d=6', '-filter_complex', "[0][1]overlay=x='80+t*180':y=340", '-c:v', 'libx264', '-preset', 'veryfast', '-g', '30', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(dir, 'media/screen.mp4')]);
  });
  await tab(page, 'Fundo');
  await page.click('button:has-text("Preencher")');
  await expect.poll(() => editOf(dir).canvas.fit, { timeout: 5000 }).toBe('cover');
  await page.keyboard.press('End');
  await shot(page, 'vertical');
  const out = path.join(root, 'vertical.mp4');
  await exportTo(page, dir, out, { width: 720, height: 1280 });
  for (const t of [0.2, 2, 4, 5.8]) {
    const g = gray(out, t, 72, 128);
    let white = 0; for (const v of g) if (v > 200) white++;
    expect(white, `square visible at ${t}`).toBeGreaterThan(20);
    for (const i of [0, 71, 127 * 72, 127 * 72 + 71]) { expect(g[i], 'filled to the corners').toBeGreaterThan(40); expect(g[i]).toBeLessThan(56); }
  }
});

test('preview: webcam and annotations are dragged where they are drawn; a click still centres a manual zoom', async () => {
  const { page, dir } = await openWith({ webcam: true }, 6, (m) => {
    m.edit.zoom.enabled = false;
    m.edit.webcam.enabled = true;
    const a = { w: 0.2, h: 0.2, color: '#7CF2C2', text: '', size: 54, thickness: 8, filled: true, strength: 0.6, hide: 'pixel', start: 0, end: 6 };
    m.edit.annotations = [
      { ...a, id: 'n-blur', kind: 'blur', x: 0.32, y: 0.3 }, { ...a, id: 'n-high', kind: 'highlight', x: 0.3, y: 0.28, w: 0.42, h: 0.46 },
      { ...a, id: 'n-box', kind: 'box', x: 0.55, y: 0.5, color: '#ff8fb8' }, { ...a, id: 'n-arrow', kind: 'arrow', x: 0.7, y: 0.35, w: -0.12, h: 0.12, color: '#f5c06b' },
      { ...a, id: 'n-text', kind: 'text', x: 0.5, y: 0.4, w: 0, h: 0, text: 'Duas linhas\nde texto' },
    ];
    m.edit.zoom.manual = [{ id: 'k', t: 0, duration: 6, x: 0.5, y: 0.5, zoom: 1.6, easing: 'linear', transitionIn: 0, transitionOut: 0, followCursor: false }];
  });
  const box = (await page.locator('.stage-canvas canvas').boundingBox())!;
  const P = (x: number, y: number) => [box.x + x * box.width, box.y + y * box.height] as const;
  const before = editOf(dir).webcam;
  await page.mouse.click(...P(before.x, before.y));
  await expect(page.locator('.tabs [aria-selected=true]')).toHaveText('Webcam');
  await expect(page.locator('.stage-sel')).toBeVisible();
  await shot(page, 'preview-webcam');
  await page.mouse.move(...P(before.x, before.y)); await page.mouse.down();
  await page.mouse.move(...P(0.2, 0.3), { steps: 5 }); await page.mouse.up();
  await expect.poll(() => editOf(dir).webcam.x, { timeout: 5000 }).toBeCloseTo(0.2, 1);
  expect(editOf(dir).webcam.y).toBeCloseTo(0.3, 1);

  // under a 1.6x zoom the text is still grabbed where it is seen, and follows the pointer one to one
  await page.click('.stage-canvas', { position: { x: 5, y: 5 } });
  const card = 1 - 2 * 0.06; // default margin, on the short side
  const cw = box.width - 2 * 0.06 * box.height; const ch = box.height * card;
  const at = (x: number, y: number) => [box.x + box.width / 2 + (x - 0.5) * 1.6 * Math.min(cw, ch * 16 / 9), box.y + box.height / 2 + (y - 0.5) * 1.6 * Math.min(ch, cw * 9 / 16)] as const;
  await page.mouse.move(...at(0.5, 0.4)); await page.mouse.down();
  await page.mouse.move(...at(0.6, 0.5), { steps: 5 }); await page.mouse.up();
  await expect.poll(() => editOf(dir).annotations.find((a: any) => a.id === 'n-text').x, { timeout: 5000 }).toBeCloseTo(0.6, 2);
  await expect(page.locator('#note-text')).toHaveValue('Duas linhas\nde texto');
  await shot(page, 'preview-notes');

  await page.click('.tl-kf');
  await page.mouse.click(...at(0.4, 0.45));
  await expect.poll(() => editOf(dir).zoom.manual[0].x, { timeout: 5000 }).toBeCloseTo(0.4, 2);
  expect(editOf(dir).annotations.find((a: any) => a.id === 'n-text').x).toBeCloseTo(0.6, 2);
});
