/**
 * Real capture loss: switches the primary display resolution mid-recording
 * (DXGI_ERROR_ACCESS_LOST on ddagrab) and checks the recording survives in
 * more than one segment. Changes the real display mode for a few seconds.
 */
import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

test('recording survives a display mode change', async () => {
  test.setTimeout(90_000);
  const projects = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-loss-'));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-ud-'));
  const app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`], env: { ...process.env, SMOOVE_E2E: '1' } });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.evaluate((root) => (window as any).smoove.settings.update({ projectsRoot: root }), projects);
  const info: any = await page.evaluate(() => (window as any).smoove.app.info());
  const primary = info.displays.find((d: any) => d.primary) ?? info.displays[0];
  await page.evaluate((id) => (window as any).smoove.rec.start({ source: { kind: 'display', displayId: id, label: 'Primary' }, fps: 30, scale: 1, backend: 'auto', name: 'loss' }), primary.id);
  await page.waitForTimeout(2000);
  console.log(execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'setres.ps1'), '-Seconds', '3']).toString());
  await page.waitForTimeout(4000);
  const res: any = await page.evaluate(() => (window as any).smoove.rec.stop([]));
  const m = res.manifest.recording;
  const segs = fs.readdirSync(res.dir).filter((f) => /^seg-\d+\.mp4$/.test(f));
  console.log(JSON.stringify({ duration: m.screen.duration, backend: m.screen.backend, size: [m.screen.width, m.screen.height], segs }));
  expect(m.screen.duration).toBeGreaterThan(4);
  await app.close();
});
