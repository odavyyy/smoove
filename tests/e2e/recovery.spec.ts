/** Crash recovery: kill the app mid-recording, relaunch, recover the session. */
import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { ffmpegBin } from './fixture';

// only the FFmpeg this app runs: other programs on the machine may be using their own
const ffmpegCount = () => execSync('powershell -NoProfile -Command "(Get-Process ffmpeg -ErrorAction SilentlyContinue).Path; exit 0"').toString().split(/\r?\n/).filter((l) => l && path.normalize(l).toLowerCase() === path.normalize(ffmpegBin()).toLowerCase()).length;

test('recovers a recording after the app is killed', async () => {
  const projects = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-recov-'));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-ud-'));
  const launch = () => electron.launch({ args: ['.', `--user-data-dir=${userData}`] });
  let app = await launch();
  let page = await app.firstWindow();
  await page.waitForSelector('.rail');
  await page.evaluate((root) => (window as any).smoove.settings.update({ projectsRoot: root }), projects);
  const info: any = await page.evaluate(() => (window as any).smoove.app.info());
  const d = info.displays.find((x: any) => x.primary) ?? info.displays[0];
  await page.evaluate((id) => (window as any).smoove.rec.start({ source: { kind: 'display', displayId: id, label: 'Primary' }, fps: 30, scale: 0.5, backend: 'auto', name: 'crash' }), d.id);
  await page.waitForTimeout(3000);
  // hard kill of the MAIN process (Playwright's own handle is only a launcher)
  const mainPid = await app.evaluate(() => process.pid);
  const before = ffmpegCount();
  execSync(`taskkill /F /PID ${mainPid}`);
  await new Promise((r) => setTimeout(r, 2000));
  // the capture watchdog must have stopped the orphaned FFmpeg
  expect(before).toBeGreaterThan(0);
  expect(ffmpegCount(), 'FFmpeg kept capturing after the app died').toBe(0);

  app = await launch();
  page = await app.firstWindow();
  await page.waitForSelector('.rail');
  const list: any[] = await page.evaluate(() => (window as any).smoove.projects.list());
  const crashed = list.find((p) => p.recovering);
  expect(crashed, 'interrupted session should be listed as recovering').toBeTruthy();
  const res: any = await page.evaluate((dir) => (window as any).smoove.projects.recover(dir), crashed.dir);
  console.log(JSON.stringify({ duration: res.manifest.recording.screen.duration, cursor: res.manifest.recording.tracks.cursor }));
  expect(res.manifest.recording.screen.duration).toBeGreaterThan(1.5);
  const after: any[] = await page.evaluate(() => (window as any).smoove.projects.list());
  expect(after.find((p) => p.dir === res.dir)?.recovering).toBeFalsy();
  await app.close();
});
