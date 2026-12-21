/**
 * Updater in the PACKAGED app (SMOOVE_EXE=…\win-unpacked\Smoove.exe), with the
 * real GitHub and no test switches: the install kind is detected for real, the
 * automatic check fires by itself ~10 s after start, and the request leaves
 * through the updater's own session (the main session still blocks the rest).
 * Until a version is published the answer is "no release yet".
 */
import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const exe = process.env.SMOOVE_EXE;

test('packaged app: detects the install kind and checks for updates by itself', async () => {
  test.skip(!exe, 'set SMOOVE_EXE to the packaged Smoove.exe');
  test.setTimeout(90_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-pkg-upd-'));
  const env = { ...process.env } as Record<string, string>;
  for (const k of ['SMOOVE_E2E', 'SMOOVE_UPDATE_TEST_URL', 'SMOOVE_UPDATE_TEST_INSTALL']) delete env[k];
  const app = await electron.launch({ executablePath: exe!, args: [`--user-data-dir=${userData}`], env });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  const first = await page.evaluate(() => (window as any).smoove.update.get());
  expect(first.installType).toBe(process.env.SMOOVE_EXPECT_INSTALL ?? 'zip');
  expect(first.testServer).toBe(false);
  // automatic check after ~10 s
  await expect.poll(async () => (await page.evaluate(() => (window as any).smoove.update.get())).checkedAt, { timeout: 25_000 }).not.toBeNull();
  const s = await page.evaluate(() => (window as any).smoove.update.get());
  console.log('PACKAGED UPDATE STATE', JSON.stringify({ status: s.status, installType: s.installType, message: s.message }));
  expect(['no-release', 'up-to-date', 'available']).toContain(s.status);
  await app.close();
  const logs = fs.readdirSync(path.join(userData, 'logs')).map((f) => fs.readFileSync(path.join(userData, 'logs', f), 'utf8')).join('\n');
  expect(logs).toMatch(/updater ready/);
  expect(logs).toMatch(/update check/);
  expect(logs).not.toMatch(/blocked network request.*github/);
});
