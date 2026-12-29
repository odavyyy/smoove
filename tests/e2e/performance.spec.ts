/** Preview quality and the "use the video card" switch, including a real export with the card turned off. */
import { test, expect, _electron as electron, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeFixture, probeFile } from './fixture';

const start = async (settings: object = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-perf-'));
  const dir = makeFixture(root, { seconds: 6, width: 1280, height: 720 });
  const file = path.join(dir, 'project.json');
  const m = JSON.parse(fs.readFileSync(file, 'utf8'));
  m.edit.camera3d.enabled = true;
  fs.writeFileSync(file, JSON.stringify(m));
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-ud-'));
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ projectsRoot: root, ...settings }));
  const app = await electron.launch({ args: ['.', `--user-data-dir=${ud}`], env: { ...process.env, SMOOVE_E2E: '1' } as Record<string, string> });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => { throw e; });
  await page.setViewportSize({ width: 1440, height: 900 });
  await app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.setIgnoreMouseEvents(true); });
  return { app, page, root, dir, ud };
};
const size = (page: Page) => page.locator('canvas[aria-label="Prévia do vídeo"]').evaluate((c: HTMLCanvasElement) => ({ w: c.width, css: Math.round(c.getBoundingClientRect().width) }));

test('preview quality: fewer pixels while playing, full when stopped, remembered', async () => {
  const { app, page, ud } = await start();
  try {
    await page.click('.project');
    const sel = page.getByLabel('Qualidade da prévia');
    await expect(sel).toHaveValue('auto');
    await expect.poll(async () => (await size(page)).w).toBeGreaterThan(500);
    const full = await size(page);
    await sel.selectOption('low');
    await page.locator('.transport .primary').first().click();
    await expect.poll(async () => (await size(page)).w).toBeLessThan(full.w * 0.55);
    expect((await size(page)).css).toBe(full.css); // same size on screen
    await page.waitForTimeout(500);
    await page.locator('.transport .primary').first().click();
    await expect.poll(async () => (await size(page)).w).toBe(full.w);
    expect(JSON.parse(fs.readFileSync(path.join(ud, 'settings.json'), 'utf8')).preview.quality).toBe('low');
    await expect(page.locator('.toast.error')).toHaveCount(0);
  } finally { await app.close(); }
});

test('video card switch: shown in settings and asks for a restart', async () => {
  const { app, page, ud } = await start();
  try {
    await page.locator('nav.rail button', { hasText: 'Ajustes' }).click();
    const t = page.getByLabel('Usar a placa de vídeo');
    const g = await page.evaluate(() => (window as any).smoove.app.gpu());
    test.skip(!g.compatible, 'no video card on this machine');
    await expect(t).toBeEnabled();
    await expect(t).toBeChecked();
    await expect(page.getByText(g.name).first()).toBeVisible();
    await t.evaluate((e: HTMLInputElement) => e.click());
    await expect(page.getByText('Reinicie o Smoove para aplicar.')).toBeVisible();
    expect(JSON.parse(fs.readFileSync(path.join(ud, 'settings.json'), 'utf8')).gpu.enabled).toBe(false);
    await t.evaluate((e: HTMLInputElement) => e.click());
    await expect(page.getByText('Reinicie o Smoove para aplicar.')).toHaveCount(0);
  } finally { await app.close(); }
});

test('video card off: the 3D camera still exports, on the CPU', async () => {
  test.setTimeout(240_000);
  const { app, page, root, dir } = await start({ gpu: { enabled: false } });
  try {
    const out = path.join(root, 'cpu.mp4');
    const r: any = await page.evaluate(async ({ dir, out }) => {
      const s = (window as any).smoove;
      const { project } = await s.projects.load(dir);
      const base = await s.settings.get();
      return await new Promise((resolve) => {
        const off = s.export.onProgress((p: any) => { if (['done', 'error', 'cancelled'].includes(p.phase)) { off(); resolve(p); } });
        s.export.start({ dir, edit: project.manifest.edit, settings: { ...base.export, width: 1280, height: 720, fps: 30 }, outPath: out, range: { start: 0, end: 2 } }).catch((e: Error) => { off(); resolve({ phase: 'error', message: e.message }); });
      });
    }, { dir, out });
    expect(r.phase, r.message).toBe('done');
    expect(r.encoder).toBe('libx264');
    expect(r.decoderHw).toContain('software');
    expect(probeFile(out)).toMatchObject({ width: 1280, height: 720 });
    console.log(`CPU only, 3D 720p: ${r.renderFps.toFixed(1)} fps`);
    // the switch can be turned back on
    await page.locator('nav.rail button', { hasText: 'Ajustes' }).click();
    const g = await page.evaluate(() => (window as any).smoove.app.gpu());
    if (g.compatible) { await expect(page.getByLabel('Usar a placa de vídeo')).toBeEnabled(); await expect(page.getByLabel('Usar a placa de vídeo')).not.toBeChecked(); }
    await page.screenshot({ path: 'test-results/ajustes.png' });
  } finally { await app.close(); }
});
