/**
 * Webcam + mic + system-audio capture through the UI, using Chromium's fake
 * media devices (no real camera/microphone is opened).
 */
import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probeFile } from './fixture';

test('records webcam + mic + system audio with the screen and lines them up', async () => {
  const projects = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-dev-'));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-ud-'));
  const app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const page = await app.firstWindow();
  await page.waitForSelector('.rail');
  const ids: any = await page.evaluate(async (root) => {
    const s = (window as any).smoove;
    const devs = await navigator.mediaDevices.enumerateDevices();
    const cam = devs.find((d) => d.kind === 'videoinput');
    const mic = devs.find((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications') ?? devs.find((d) => d.kind === 'audioinput');
    await s.settings.update({ projectsRoot: root, recording: { webcamId: cam?.deviceId ?? '', micId: mic?.deviceId ?? '', includeSystemAudio: true, countdown: 0, fps: 30, scale: 0.5 } });
    return { cam: cam?.label, mic: mic?.label };
  }, projects);
  console.log('devices', JSON.stringify(ids));
  await page.click('.rail button:has-text("Gravar")');
  await page.waitForSelector('button:has-text("Começar a gravar")');
  await page.waitForTimeout(1000);
  await page.click('button:has-text("Começar a gravar")');
  await page.waitForSelector('button:has-text("Parar e editar")', { timeout: 30000 });
  await page.waitForTimeout(4000);
  await page.click('button:has-text("Parar e editar")');
  await page.waitForSelector('.stage-canvas canvas', { timeout: 120000 });
  const list: any[] = await page.evaluate(() => (window as any).smoove.projects.list());
  const dir = list[0].dir;
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8'));
  const r = m.recording;
  const span = (s: any) => s.intervals.reduce((a: number, i: any) => a + (i.epochEnd - i.epochStart) / 1000, 0);
  const report = {
    screen: { dur: r.screen.duration, start: r.screen.intervals[0].epochStart },
    webcam: r.webcam && { span: span(r.webcam), startDelta: (r.webcam.intervals[0].epochStart - r.screen.intervals[0].epochStart) / 1000, size: [r.webcam.width, r.webcam.height], file: probeFile(path.join(dir, r.webcam.file)) },
    mic: r.mic && { span: span(r.mic), startDelta: (r.mic.intervals[0].epochStart - r.screen.intervals[0].epochStart) / 1000, file: probeFile(path.join(dir, r.mic.file)) },
    system: r.system ? { span: span(r.system), file: probeFile(path.join(dir, r.system.file)) } : null,
    tracks: r.tracks,
  };
  console.log(JSON.stringify(report, null, 1));
  expect(r.webcam).toBeTruthy();
  expect(r.mic).toBeTruthy();
  // renderer streams start within a fraction of a second of the screen
  expect(Math.abs(report.webcam.startDelta)).toBeLessThan(1);
  expect(Math.abs(report.mic.startDelta)).toBeLessThan(1);
  // recorded media length matches the clock intervals
  expect(Math.abs(report.webcam.file.duration - report.webcam.span)).toBeLessThan(0.5);
  expect(Math.abs(report.mic.file.duration - report.mic.span)).toBeLessThan(0.5);
  expect(r.tracks.vad).toBeTruthy();
  await app.close();
});
