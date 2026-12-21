/**
 * README media: records a real screen session of the demo app in
 * scripts/demo (fictional data) with the real mouse and keyboard, edits it in
 * Smoove and saves screenshots, an exported MP4 and a GIF to .shots/media/.
 * Moves the real mouse and types: run only on purpose with
 *   SMOOVE_README_MEDIA=1 npx playwright test readme-media
 */
import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ffmpegBin } from './fixture';

const OUT = path.resolve('.shots/media');

test('README media from a real recording', async () => {
  test.skip(fs.existsSync(path.join(OUT, 'project')) && !process.env.SMOOVE_RERECORD, 'already recorded (SMOOVE_RERECORD=1 to redo)');
  test.setTimeout(600_000);
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const projects = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-media-'));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-ud-'));
  const app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`], env: { ...process.env, SMOOVE_E2E: '1' } });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.evaluate((root) => (window as any).smoove.settings.update({ projectsRoot: root }), projects);
  const info: any = await page.evaluate(() => (window as any).smoove.app.info());
  const primary = info.displays.find((d: any) => d.primary) ?? info.displays[0];

  // the scene: demo app, fullscreen on top of everything
  const demo = await electron.launch({ args: [path.resolve('scripts/demo/main.cjs')] });
  const dp = await demo.firstWindow();
  await dp.waitForSelector('#new-task');
  await dp.waitForTimeout(1500);
  const c = async (sel: string, fx = 0.5, fy = 0.5) => { const b = (await dp.locator(sel).first().boundingBox())!; return `${Math.round(b.x + b.width * fx)} ${Math.round(b.y + b.height * fy)}`; };
  const drive = (script: string) => execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.resolve('scripts/demo/drive.ps1'), '-Script', script]);
  drive(`m ${await c('.board', 0.62, 0.55)} 300`);
  const p1 = await c('#new-task');
  const bar = await c('.prog', 0.55, 0.5);

  const rec: any = await page.evaluate((id) => (window as any).smoove.rec.start({ source: { kind: 'display', displayId: id, label: 'Tela' }, fps: 60, scale: 1, backend: 'auto', name: 'Quadro de tarefas' }), primary.id);
  expect(rec.rect.x).toBe(0);
  drive(`w 900;m ${bar} 900;w 500;m ${p1} 750;w 250;c;w 700`);
  drive(`t Gravar o tutorial do Smoove;w 400`);
  drive(`m ${await c('#prio-high')} 650;w 200;c;w 500;m ${await c('#create')} 700;w 200;c;w 1100`);
  drive(`m ${await c('#chk-doing')} 900;w 250;c;w 1300;m ${await c('.prog', 0.4, 0.5)} 1000;w 1600`);
  const res: any = await page.evaluate(() => (window as any).smoove.rec.stop([]));
  await demo.close();
  console.log('recorded', JSON.stringify({ duration: res.manifest.recording.screen.duration, encoder: res.manifest.recording.screen.encoder }));
  fs.cpSync(res.dir, path.join(OUT, 'project'), { recursive: true });
  await app.close();
});

/** Hide local paths in the screenshots. */
async function hidePaths(page: import('@playwright/test').Page): Promise<void> {
  await page.evaluate(([home, tmp, repo]) => {
    const sub = (t: string) => t.split(repo).join('C:\\Smoove').split(tmp).join('C:\\Temp').split(home).join('C:\\Users\\voce');
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.nodeValue) n.nodeValue = sub(n.nodeValue);
  }, [os.homedir(), os.tmpdir(), process.cwd()]);
}

test('README media: edit and export the recording', async () => {
  test.setTimeout(600_000);
  const src = path.join(OUT, 'project');
  test.skip(!fs.existsSync(src), 'record first');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-media-'));
  fs.cpSync(src, path.join(root, 'Quadro de tarefas'), { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-ud-'));
  const app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`], env: { ...process.env, SMOOVE_E2E: '1' } });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate((r) => (window as any).smoove.settings.update({ projectsRoot: r }), root);
  await page.reload();
  await page.waitForSelector('.project', { timeout: 15000 });
  await hidePaths(page);
  await page.screenshot({ path: path.join(OUT, 'home.png') });
  await page.click('.project');
  await page.waitForSelector('.stage-canvas canvas', { timeout: 15000 });
  await page.selectOption('.preset-bar select', { label: 'Fluido (estilo Apple)' });
  await page.waitForTimeout(1500);
  const seek = async (s: number) => { await page.click('.stage-canvas'); await page.keyboard.press('Home'); for (let i = 0; i < s; i++) await page.keyboard.press('Shift+ArrowRight'); await page.waitForTimeout(1200); };
  for (const s of [3, 6, 9, 11, 13]) { await seek(s); await page.locator('.stage-canvas').screenshot({ path: path.join(OUT, `stage-${s}.png`) }); }
  await page.click('.tabs [role=tab]:has-text("Cursor")');
  await seek(9);
  await page.screenshot({ path: path.join(OUT, 'editor.png') });

  const out = path.join(OUT, 'demo.mp4');
  fs.rmSync(out, { force: true });
  await app.evaluate(({ dialog }, o) => { (dialog as any).showSaveDialog = async () => ({ canceled: false, filePath: o }); }, out);
  await page.click('.rail button:has-text("Exportar")');
  await page.waitForTimeout(1500);
  await page.click('button:has-text("Exportar vídeo")');
  await page.waitForSelector('button:has-text("Mostrar na pasta")', { timeout: 300000 });
  await hidePaths(page);
  await page.screenshot({ path: path.join(OUT, 'export.png') });
  expect(fs.statSync(out).size).toBeGreaterThan(100_000);
  await app.close();

  // GIF for the README (GitHub plays GIFs inline): 800 px, 20 fps, ~7 MB
  const ff = ffmpegBin();
  execFileSync(ff, ['-v', 'error', '-y', '-i', out, '-vf', 'fps=20,scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle', path.join(OUT, 'demo.gif')]);
});
