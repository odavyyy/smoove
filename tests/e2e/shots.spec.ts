/** Visual check: opens every view on a synthetic project and saves screenshots to .shots/. */
import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeFixture } from './fixture';

/**
 * Screenshots go into the README: replace local paths and live desktop
 * thumbnails with neutral stand-ins so no personal content leaks.
 */
async function scrub(page: import('@playwright/test').Page): Promise<void> {
  const repo = process.cwd();
  await page.evaluate(([home, tmp, repo]) => {
    const sub = (t: string) => t.split(repo).join('C:\\Smoove').split(tmp).join('C:\\Temp').split(home).join('C:\\Users\\voce');
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.nodeValue) n.nodeValue = sub(n.nodeValue);
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('[title]'))) el.title = sub(el.title);
    const c = document.createElement('canvas'); c.width = 320; c.height = 180;
    const g = c.getContext('2d')!; const gr = g.createLinearGradient(0, 0, 320, 180);
    gr.addColorStop(0, '#1d2230'); gr.addColorStop(1, '#2b3a4a'); g.fillStyle = gr; g.fillRect(0, 0, 320, 180);
    g.fillStyle = '#3a4a5c'; g.fillRect(24, 22, 272, 14); g.fillRect(24, 50, 120, 100); g.fillRect(156, 50, 140, 100);
    const neutral = c.toDataURL();
    for (const img of Array.from(document.querySelectorAll<HTMLImageElement>('.src-card > img, .source img, img[src^="data:image/png"]'))) if (img.width > 40) img.src = neutral;
  }, [os.homedir(), os.tmpdir(), repo]);
  await page.waitForTimeout(150);
}

test('screenshots of every view', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-shots-'));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-ud-'));
  makeFixture(root, { seconds: 12, webcam: true });
  const app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`] });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate((r) => (window as any).smoove.settings.update({ projectsRoot: r }), root);
  await page.reload();
  await page.waitForSelector('.project, .empty', { timeout: 15000 });
  await page.screenshot({ path: '.shots/1-home.png' });
  await page.click('.project');
  await page.waitForSelector('.stage-canvas canvas', { timeout: 15000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: '.shots/2-editor.png' });
  // interactions: play, split, manual zoom, undo/redo
  await page.click('.transport .btn.primary.icon-only');
  await page.waitForTimeout(1500);
  await page.keyboard.press('Space');
  const t1 = await page.textContent('.transport .tc b');
  await page.keyboard.press('s');
  const segs1 = await page.locator('.tl-seg').count();
  await page.keyboard.press('z');
  const kf1 = await page.locator('.tl-kf').count();
  await page.keyboard.press('Control+z');
  const kf2 = await page.locator('.tl-kf').count();
  await page.keyboard.press('Control+Shift+z');
  const kf3 = await page.locator('.tl-kf').count();
  // inspector explanations
  await page.click('.tabs [role=tab]:has-text("Zoom")');
  await page.waitForTimeout(400);
  await page.screenshot({ path: '.shots/2c-inspector-zoom.png' });
  await page.click('.tabs [role=tab]:has-text("Cursor")');
  await page.waitForTimeout(400);
  await page.screenshot({ path: '.shots/2d-inspector-cursor.png' });
  // save the current look as a preset from the editor, then apply it back
  await page.click('.preset-bar button:has-text("Salvar")');
  await page.fill('dialog input', 'Meu estilo e2e');
  await page.screenshot({ path: '.shots/2f-save-preset.png' });
  await page.click('dialog button[type=submit]');
  await expect(page.locator('.preset-bar select optgroup[label="Minhas"] option')).toHaveText(['Meu estilo e2e']);
  const saved = await page.evaluate(() => (window as any).smoove.presets.list());
  const mine = saved.find((p: any) => p.name === 'Meu estilo e2e');
  expect(mine.edit.segments).toBeUndefined();
  expect(mine.edit.cursor.size).toBeGreaterThan(0);
  // same name again → asks to replace, keeps one preset
  await page.click('.preset-bar button:has-text("Salvar")');
  await page.fill('dialog input', 'meu ESTILO e2e');
  await page.click('dialog button[type=submit]');
  await page.click('dialog button:has-text("Substituir")');
  await page.waitForTimeout(300);
  const again = await page.evaluate(() => (window as any).smoove.presets.list());
  expect(again.filter((p: any) => !p.builtIn)).toHaveLength(1);
  expect(again.find((p: any) => !p.builtIn).name).toBe('meu ESTILO e2e'); // takes the name as typed
  await page.selectOption('.preset-bar select', { label: 'meu ESTILO e2e' });
  await page.selectOption('select[aria-label="Estilo pronto do cursor"]', 'apple');
  await page.waitForTimeout(400);
  await page.screenshot({ path: '.shots/2e-cursor-apple.png' });
  await page.keyboard.press('Home');
  await page.click('.transport .btn.primary.icon-only');
  for (let i = 0; i < 6; i++) { await page.waitForTimeout(350); await page.locator('.stage-canvas').screenshot({ path: `.shots/cursor-apple-${i}.png` }); }
  await page.keyboard.press('Space');
  await page.keyboard.press('Home');
  fs.writeFileSync('.shots/interactions.json', JSON.stringify({ t1, segs1, kf1, kf2, kf3 }));
  await page.waitForTimeout(800);
  await page.screenshot({ path: '.shots/2b-editor-edited.png' });
  for (const tab of ['Fundo', 'Cursor', 'Webcam', 'Áudio']) {
    await page.click(`.tabs button:has-text("${tab}")`);
    await page.waitForTimeout(400);
  }
  await page.screenshot({ path: '.shots/3-editor-audio.png' });
  // analysis: VAD (worker) and face detection (MediaPipe)
  await page.click('.analysis-bar button:has-text("Detectar fala")');
  await page.waitForSelector('.analysis-bar[hidden]', { state: 'attached', timeout: 60000 });
  const speech = await page.locator('.tl-block[title="Fala detectada"]').count();
  await page.click('.tabs button:has-text("Webcam")');
  await page.click('section:has(h3:text-is("Rastreamento de rosto")) .section-head .switch input');
  await page.click('button:has-text("Analisar agora")');
  const faceMsg = await page.waitForFunction(() => { const b = document.querySelector('.analysis-bar') as HTMLElement; return b && (b.hidden ? 'ok' : /falhou|ausentes|indispon|Error/i.test(b.textContent ?? '') ? b.textContent : null); }, null, { timeout: 120000 }).then((h) => h.jsonValue());
  fs.writeFileSync('.shots/analysis.json', JSON.stringify({ speech, faceMsg }));
  // export through the UI with the save dialog stubbed
  const out = path.join(root, 'ui-export.mp4');
  await app.evaluate(({ dialog }, o) => { (dialog as any).showSaveDialog = async () => ({ canceled: false, filePath: o }); }, out);
  await page.click('.rail button:has-text("Exportar")');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: '.shots/4-export.png' });
  await page.click('button:has-text("Exportar vídeo")');
  await page.waitForSelector('button:has-text("Mostrar na pasta")', { timeout: 120000 });
  await page.screenshot({ path: '.shots/4b-export-done.png' });
  fs.writeFileSync('.shots/export.json', JSON.stringify({ exists: fs.existsSync(out), size: fs.existsSync(out) ? fs.statSync(out).size : 0 }));
  // cursor only, transparent background
  const outAlpha = path.join(root, 'ui-cursor.mov');
  await app.evaluate(({ dialog }, o) => { (dialog as any).showSaveDialog = async () => ({ canceled: false, filePath: o }); }, outAlpha);
  await page.click('label.switch:has(input[aria-label="Exportar só o cursor"])');
  await expect(page.locator('button:has-text("Exportar cursor")')).toBeVisible();
  await page.screenshot({ path: '.shots/4c-export-cursor.png' });
  await page.click('button:has-text("Exportar cursor")');
  await page.waitForFunction(() => document.body.innerText.includes('ui-cursor.mov') || !!document.querySelector('.notice.error') || document.body.innerText.includes('Concluído'), null, { timeout: 120000 });
  await page.waitForSelector('button:has-text("Mostrar na pasta")', { timeout: 120000 });
  await page.waitForTimeout(500);
  expect(fs.existsSync(outAlpha) && fs.statSync(outAlpha).size > 10_000).toBe(true);
  await page.click('.rail button:has-text("Ajustes")');
  await page.waitForTimeout(8000);
  await scrub(page);
  await page.screenshot({ path: '.shots/5-settings.png', fullPage: true });
  await page.click('.rail button:has-text("Gravar")');
  await page.waitForTimeout(3000);
  await scrub(page);
  await page.screenshot({ path: '.shots/6-record.png' });
  // typed frame rate
  await page.fill('input[aria-label="Quadros por segundo (número)"]', '144');
  await page.keyboard.press('Enter');
  await expect(page.locator('p.hint:has-text("Acima de 60 fps")')).toBeVisible();
  expect((await page.evaluate(() => (window as any).smoove.settings.get())).recording.fps).toBe(144);
  await page.screenshot({ path: '.shots/6c-record-144fps.png' });
  await page.click('.field:has-text("Gravar só o mouse") label.switch');
  await expect(page.locator('select[aria-label="Webcam"]')).toHaveCount(0);
  await page.screenshot({ path: '.shots/6b-record-mouse-only.png' });
  await page.click('.field:has-text("Gravar só o mouse") label.switch');
  fs.writeFileSync('.shots/errors.txt', errors.join('\n'));
  await app.close();
});
