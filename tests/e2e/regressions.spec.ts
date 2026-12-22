/** Regressions found in the 0.1.1 review: inspector, webcam, export size, click sounds. */
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeFixture, ffmpegBin, probeFile } from './fixture';

const FF = ['-hide_banner', '-loglevel', 'error', '-y'];

// a failed test must not leave the app (and the worker) hanging
let running: ElectronApplication | null = null;
test.afterEach(async () => { await running?.close().catch(() => undefined); running = null; });

async function open(change?: (edit: any, manifest: any, dir: string) => void, args: string[] = []): Promise<{ app: ElectronApplication; page: Page; dir: string; root: string }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-reg-'));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-ud-'));
  const dir = makeFixture(root, { seconds: 4, width: 1280, height: 720, webcam: true });
  const file = path.join(dir, 'project.json');
  const m = JSON.parse(fs.readFileSync(file, 'utf8'));
  change?.(m.edit, m, dir);
  fs.writeFileSync(file, JSON.stringify(m));
  const app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`, ...args], env: { ...process.env, SMOOVE_E2E: '1' } as Record<string, string> });
  running = app;
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1440, height: 900 });
  // the real mouse passing over the window would break the simulated drags
  await app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.setIgnoreMouseEvents(true); });
  await page.evaluate((r) => (window as any).smoove.settings.update({ projectsRoot: r }), root);
  await page.reload();
  await page.click('.project');
  await expect(page.locator('.stage-canvas .loading')).toHaveCount(0, { timeout: 20000 });
  return { app, page, dir, root };
}
const tab = (page: Page, name: string) => page.click(`.tabs [role=tab]:has-text("${name}")`);
const section = (page: Page, title: string) => page.locator('section.section').filter({ has: page.locator(`h3:text-is("${title}")`) });
const saved = async (page: Page, dir: string) => { await page.waitForTimeout(900); return JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8')).edit; };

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
/** RGB of one pixel of a video at time t. */
function pixel(file: string, t: number, x: number, y: number): number[] {
  return [...execFileSync(ffmpegBin(), [...FF, '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `crop=2:2:${x}:${y},format=rgb24`, '-f', 'rawvideo', '-'])].slice(0, 3);
}

test('inspector: arrows, sliders, shortcuts and colours', async () => {
  const { app, page, dir } = await open();
  // arrow: turning the section on opens it, and the arrow keeps working after that
  await tab(page, 'Cursor');
  const glow = section(page, 'Brilho');
  await expect(glow.getByLabel('Raio', { exact: true })).toBeHidden();
  await glow.locator('.switch').click();
  await expect(glow.getByLabel('Raio', { exact: true })).toBeVisible();
  for (const open of [false, true, false, true]) {
    await glow.locator('.section-head button').click();
    if (open) await expect(glow.getByLabel('Raio', { exact: true })).toBeVisible(); else await expect(glow.getByLabel('Raio', { exact: true })).toBeHidden();
  }
  // same title in another tab has its own state
  await expect(section(page, 'Sombra')).toHaveClass(/collapsed/);
  await tab(page, 'Fundo');
  await expect(section(page, 'Sombra')).not.toHaveClass(/collapsed/);

  // dragging works for sliders whose settings also drive the panel layout
  const drag = async (label: string, sec: string) => {
    const r = section(page, sec).locator(`input[type=range][aria-label="${label}"]`).first();
    await r.scrollIntoViewIfNeeded();
    const b = (await r.boundingBox())!;
    const y = b.y + b.height / 2;
    await page.mouse.move(b.x + b.width * 0.3, y); await page.mouse.down();
    for (let i = 3; i <= 9; i++) await page.mouse.move(b.x + (b.width * i) / 10, y);
    await page.mouse.up();
    return Number(await r.inputValue());
  };
  await tab(page, 'Áudio');
  expect(await drag('Volume', 'Microfone')).toBeGreaterThan(165);
  // an analysis that ends in the middle of a drag must not take the slider away
  const vol = section(page, 'Microfone').locator('input[type=range][aria-label="Volume"]').first();
  const vb = (await vol.boundingBox())!;
  await page.click('button:has-text("Detectar fala")');
  await page.mouse.move(vb.x + vb.width * 0.8, vb.y + vb.height / 2); await page.mouse.down();
  await page.mouse.move(vb.x + vb.width * 0.5, vb.y + vb.height / 2);
  await vol.evaluate((el) => { (window as any).__slider = el; });
  await expect.poll(() => fs.existsSync(path.join(dir, 'tracks/vad.json')), { timeout: 15000 }).toBe(true);
  await page.waitForTimeout(500);
  await page.mouse.move(vb.x + vb.width * 0.3, vb.y + vb.height / 2);
  expect(await page.evaluate(() => (window as any).__slider.isConnected)).toBe(true);
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => (window as any).__slider.isConnected)).toBe(false); // refreshed after letting go
  expect(Number(await vol.inputValue())).toBeLessThan(75);
  await tab(page, 'Zoom');
  expect(await drag('Zoom', 'Por clique')).toBeGreaterThan(3.4);

  // after a slider, Ctrl+Z still undoes
  await page.keyboard.press('Control+z');
  await expect(section(page, 'Por clique').locator('input[type=range][aria-label="Zoom"]').first()).toHaveValue('2');

  // changes that do not come from the slider itself show up in it
  await tab(page, 'Webcam');
  await page.click('button[title="superior esquerdo"]');
  await expect(page.locator('input[type=range][aria-label="Horizontal"]')).toHaveValue('14');

  // colours stored with transparency keep it
  await tab(page, 'Cursor');
  await section(page, 'Sombra').locator('.section-head button').click();
  await section(page, 'Sombra').locator('input[type=color]').fill('#ff0000');
  expect((await saved(page, dir)).cursor.shadow.color).toBe('rgba(255,0,0,0.45)');

  // click effect size is a percentage of the default
  await tab(page, 'Cliques');
  await expect(section(page, 'Botão esquerdo').locator('input[type=range][aria-label="Tamanho"]')).toHaveValue('100');
  await app.close();
});

test('webcam: removed background is transparent and the picture is not late', async () => {
  const { app, page, dir, root } = await open((e, m, d) => {
    // camera: black for 2 s, then white, encoded like the app does (B-frames)
    execFileSync(ffmpegBin(), [...FF, '-f', 'lavfi', '-i', 'color=black:s=640x480:r=30:d=2', '-f', 'lavfi', '-i', 'color=white:s=640x480:r=30:d=2', '-filter_complex', '[0][1]concat=n=2:v=1',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-g', '15', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(d, 'media/webcam.mp4')]);
    // flat green "screen"
    execFileSync(ffmpegBin(), [...FF, '-f', 'lavfi', '-i', 'color=0x00ff00:s=1280x720:r=30:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(d, 'media/screen.mp4')]);
    Object.assign(e.webcam, { x: 0.5, y: 0.5, size: 0.4 });
    e.zoom.enabled = false; e.canvas.padding = 0; e.cursor.visible = false; e.cursor.sound.enabled = false;
    m.recording.webcam.width = 640;
  });
  const a = path.join(root, 'cam.mp4');
  await exportTo(page, dir, a);
  expect(pixel(a, 1.9, 640, 360)[0]).toBeLessThan(60);
  // frame shown at 2.0 s is the first white one (it used to come 2 frames late)
  expect(pixel(a, 2.005, 640, 360)[0]).toBeGreaterThan(200);
  // nobody in the picture: with "Remover" the screen shows through, no black disc
  await page.evaluate(async (dir) => { const s = (window as any).smoove; const { project } = await s.projects.load(dir); const e = project.manifest.edit; e.webcam.background.mode = 'remove'; await s.projects.saveEdit(dir, e); }, dir);
  const b = path.join(root, 'removed.mp4');
  await exportTo(page, dir, b);
  const [r, g] = pixel(b, 1, 640, 360);
  expect(g).toBeGreaterThan(200); expect(r).toBeLessThan(80);
  await app.close();
});

test('export: size follows the project format; every click sound is audible', async () => {
  const { app, page, dir, root } = await open((e) => { e.canvas.aspect = '9:16'; e.audio.mic.enabled = false; });
  await page.click('.rail button:has-text("Exportar")');
  await expect(page.locator('.stats').first()).toContainText('1080×1920');
  await page.click('.rail button:has-text("Editor")');
  await tab(page, 'Cliques');
  const presets = await section(page, 'Som de clique').locator('select').locator('option').evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value));
  expect(presets).toEqual(expect.arrayContaining(['soft', 'pop', 'mouse', 'mouseSoft', 'trackpad']));
  for (const p of presets) {
    await page.evaluate(async ([dir, p]) => { const s = (window as any).smoove; const { project } = await s.projects.load(dir); const e = project.manifest.edit; e.cursor.sound = { enabled: true, preset: p, volume: 1 }; await s.projects.saveEdit(dir, e); }, [dir, p] as const);
    const out = path.join(root, `${p}.mp4`);
    await exportTo(page, dir, out, { width: 320, height: 568 });
    expect(probeFile(out).audio).toBe('aac');
    const peak = (from: number) => { const b = execFileSync(ffmpegBin(), [...FF, '-ss', String(from), '-t', '0.2', '-i', out, '-ac', '1', '-f', 's16le', '-']); let m = 0; let e = 0; for (let i = 0; i + 1 < b.length; i += 2) { const v = b.readInt16LE(i) / 32768; m = Math.max(m, Math.abs(v)); e += v * v; } return { m, rms: Math.sqrt(e / (b.length / 2)) }; };
    const click = peak(0.98);
    console.log(p, click);
    expect(click.m).toBeGreaterThan(0.08);
    expect(peak(2).m).toBeLessThan(0.01);
  }
  await app.close();
});

test('leaving the editor while a frame is being decoded does not freeze the window', async () => {
  const { page } = await open();
  for (let i = 0; i < 6; i++) {
    if (i) { await page.click('.rail button:has-text("Editor")'); await expect(page.locator('.stage-canvas .loading')).toHaveCount(0, { timeout: 10000 }); }
    // leave from inside the page, right when the first frame is on its way
    await page.evaluate(() => { setTimeout(() => (Array.from(document.querySelectorAll('.rail button')).find((b) => b.textContent!.includes('Gravar')) as HTMLElement).click(), 0); });
    await expect(page.locator('button:has-text("Começar a gravar")')).toBeVisible({ timeout: 8000 });
  }
});

test('recording: cancelling brings the camera preview back and frees the recorder', async () => {
  const { app, page } = await open(undefined, ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']);
  await page.evaluate(async () => {
    const cam = (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === 'videoinput');
    await (window as any).smoove.settings.update({ recording: { webcamId: cam!.deviceId, countdown: 3 } });
  });
  await page.click('.rail button:has-text("Gravar")');
  await expect(page.locator('.cam-preview')).toBeVisible();
  await page.click('button:has-text("Começar a gravar")');
  await expect(page.locator('.countdown')).toBeVisible();
  // the global "cancel" hotkey during the countdown
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('hotkey', 'cancel'));
  await expect(page.locator('.countdown')).toHaveCount(0);
  await expect(page.locator('.cam-preview')).toBeVisible();
  await page.waitForTimeout(4000);
  expect(await page.evaluate(() => (window as any).smoove.rec.status?.() ?? null)).toBeNull();
  await expect(page.locator('button:has-text("Começar a gravar")')).toBeVisible();
  await app.close();
});

test('recording: losing the capture, or cancelling while it is being saved, keeps the project', async () => {
  const { app, page, root } = await open();
  await page.evaluate(() => (window as any).smoove.settings.update({ recording: { cursorOnly: true, countdown: 0 } }));
  await page.click('.rail button:has-text("Gravar")');
  await page.click('button:has-text("Começar a gravar")');
  await expect(page.locator('button:has-text("Parar e editar")')).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(1500);
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('index.html'))!;
    w.webContents.send('rec:fatal', 'teste');
    w.webContents.send('hotkey', 'cancel');
  });
  await expect(page.locator('.stage-canvas canvas')).toBeVisible({ timeout: 30000 });
  const dirs = fs.readdirSync(root).filter((d) => d.startsWith('Mouse'));
  expect(dirs).toHaveLength(1);
  expect(fs.existsSync(path.join(root, dirs[0], 'project.json'))).toBe(true);
  await app.close();
});

test('recording: the screen capture process dying for real keeps what was recorded', async () => {
  const { app, page, root } = await open();
  await page.evaluate(() => (window as any).smoove.settings.update({ recording: { cursorOnly: false, countdown: 0, fps: 30 } }));
  await page.click('.rail button:has-text("Gravar")');
  await page.click('button:has-text("Começar a gravar")');
  await expect(page.locator('button:has-text("Parar e editar")')).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(3000);
  // only the FFmpeg started by this app
  const main = await app.evaluate(() => process.pid);
  const pids = execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='ffmpeg.exe' and ParentProcessId=${main}" | % { $_.ProcessId }`]).toString().trim().split(/\s+/).filter(Boolean);
  expect(pids).toHaveLength(1);
  execFileSync('taskkill', ['/F', '/PID', pids[0]]);
  await expect(page.locator('.stage-canvas canvas')).toBeVisible({ timeout: 40000 });
  await expect(page.locator('.stage-canvas .loading')).toHaveCount(0, { timeout: 20000 });
  const dirs = fs.readdirSync(root).filter((d) => d.startsWith('Grava'));
  expect(dirs).toHaveLength(1);
  const rec = JSON.parse(fs.readFileSync(path.join(root, dirs[0], 'project.json'), 'utf8')).recording;
  console.log('kept', rec.screen.duration, 's', rec.screen.backend);
  expect(rec.screen.duration).toBeGreaterThan(1.5);
});
