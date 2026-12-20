/**
 * Real recording: captures the primary display for a few seconds while the
 * cursor is moved to known physical positions, then checks duration, cursor
 * alignment and that the recording exports. Moves the real mouse pointer.
 */
import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { probeFile } from './fixture';

test('records the screen, tracks the cursor and exports', async () => {
  const projects = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-rec-'));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-ud-'));
  const app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`], env: { ...process.env, SMOOVE_E2E: '1' } });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.evaluate((root) => (window as any).smoove.settings.update({ projectsRoot: root }), projects);
  const info: any = await page.evaluate(() => (window as any).smoove.app.info());
  const primary = info.displays.find((d: any) => d.primary) ?? info.displays[0];
  const tPre = Date.now();
  const rec: any = await page.evaluate((id) => (window as any).smoove.rec.start({ source: { kind: 'display', displayId: id, label: 'Primary' }, fps: 30, scale: 1, backend: 'auto', name: 'e2e' }), primary.id);
  const t0 = Date.now();
  const pts = [[rec.rect.x + 200, rec.rect.y + 300], [rec.rect.x + 1200, rec.rect.y + 700], [rec.rect.x + 600, rec.rect.y + 150]];
  const tPs = Date.now();
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'movemouse.ps1'), '-Points', pts.map((p) => p.join(',')).join(';')]);
  await page.waitForTimeout(800);
  const wall = (Date.now() - t0) / 1000;
  const res: any = await page.evaluate(() => (window as any).smoove.rec.stop([]));
  const m = res.manifest.recording;
  const cursor = JSON.parse(fs.readFileSync(path.join(res.dir, m.tracks.cursor), 'utf8'));
  const near = (x: number, y: number) => cursor.some((c: any) => Math.hypot(c.x - x, c.y - y) < 4);
  const hitT = pts.map(([x, y]) => cursor.find((c: any) => Math.hypot(c.x - x + rec.rect.x, c.y - y + rec.rect.y) < 4)?.t);
  const report = { startLatency: (t0 - tPre) / 1000, hitT, wall, duration: m.screen.duration, size: [m.screen.width, m.screen.height], backend: m.screen.backend, encoder: m.screen.encoder, rect: rec.rect, scale: primary.scaleFactor, samples: cursor.length, first: cursor[0], last: cursor.at(-1),
    hits: pts.map(([x, y]) => near(x - rec.rect.x, y - rec.rect.y)) };
  console.log(JSON.stringify(report));
  expect(m.screen.duration).toBeGreaterThan(wall - 0.6);
  expect(m.screen.duration).toBeLessThan(wall + 0.6);
  expect(report.hits).toEqual([true, true, true]);

  const out = path.join(projects, 'rec-out.mp4');
  const r: any = await page.evaluate(async ({ dir, out }) => {
    const s = (window as any).smoove;
    const { project } = await s.projects.load(dir);
    const base = await s.settings.get();
    return await new Promise((resolve) => {
      const off = s.export.onProgress((p: any) => { if (['done', 'error', 'cancelled'].includes(p.phase)) { off(); resolve(p); } });
      s.export.start({ dir, edit: project.manifest.edit, settings: { ...base.export, width: 1280, height: 720, fps: 30 }, outPath: out }).catch((e: Error) => { off(); resolve({ phase: 'error', message: e.message }); });
    });
  }, { dir: res.dir, out });
  expect(r.phase, r.message).toBe('done');
  const pf = probeFile(out);
  console.log(JSON.stringify({ export: pf, encoder: r.encoder, fps: r.renderFps }));
  expect(Math.abs(pf.duration - m.screen.duration)).toBeLessThan(0.2);
  await app.close();
});
