/**
 * Updater against a fake GitHub on 127.0.0.1 (SMOOVE_UPDATE_TEST_URL, accepted
 * only with SMOOVE_E2E=1). REAL: the app, its update session, the download,
 * the SHA-256 check and the UI. SIMULATED: the server and the install kind
 * (forced to "zip"). NOT covered here: running the NSIS installer and the
 * portable hand-off (they need a published release).
 */
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { makeFixture } from './fixture';

const REPO = 'odavyyy/smoove';
const CURRENT = JSON.parse(fs.readFileSync('package.json', 'utf8')).version as string;
const NEXT = CURRENT.replace(/^(\d+)\.(\d+)\.\d+$/, (_m, a, b) => `${a}.${Number(b) + 1}.0`);
const ZIP = Buffer.concat([Buffer.from('PK'), randomBytes(2_500_000)]);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

interface Scenario { status?: number; version?: string; wrongHash?: boolean; redirectAway?: boolean; notes?: string }
let scenario: Scenario = {};
const hits: Array<{ url: string; ua: string | undefined }> = [];

const server = http.createServer((req, res) => {
  hits.push({ url: req.url ?? '', ua: req.headers['user-agent'] });
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const v = scenario.version ?? NEXT;
  const zipName = `Smoove-${v}-win-x64.zip`;
  if (req.url === `/repos/${REPO}/releases/latest`) {
    if (scenario.status) { res.writeHead(scenario.status); return res.end('{}'); }
    res.writeHead(200, { 'content-type': 'application/json' });
    const asset = (name: string, size: number) => ({ name, size, state: 'uploaded', digest: null, browser_download_url: `${base}/${REPO}/releases/download/v${v}/${name}` });
    return res.end(JSON.stringify({
      tag_name: `v${v}`, draft: false, prerelease: false, published_at: '2027-01-10T12:00:00Z',
      body: scenario.notes ?? 'Novidades:\n- item um',
      assets: [asset(zipName, ZIP.length), asset(`Smoove-Setup-${v}.exe`, 1000), asset('SHA256SUMS.txt', 300)],
    }));
  }
  const name = decodeURIComponent((req.url ?? '').split('/').pop() ?? '');
  if (name === 'SHA256SUMS.txt') { res.writeHead(200); return res.end(`${scenario.wrongHash ? '0'.repeat(64) : sha(ZIP)}  ${zipName}\n`); }
  if (name === zipName) {
    if (scenario.redirectAway) { res.writeHead(302, { location: `http://localhost:${(server.address() as { port: number }).port}/${name}` }); return res.end(); }
    res.writeHead(200, { 'content-length': ZIP.length });
    return res.end(ZIP);
  }
  res.writeHead(404); res.end();
});

let app: ElectronApplication;
let page: Page;
let userData: string;

test.beforeAll(async () => {
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as { port: number }).port;
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-upd-'));
  app = await electron.launch({
    args: ['.', `--user-data-dir=${userData}`],
    env: { ...process.env, SMOOVE_E2E: '1', SMOOVE_UPDATE_TEST_URL: `http://127.0.0.1:${port}`, SMOOVE_UPDATE_TEST_INSTALL: 'zip' },
  });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.setViewportSize({ width: 1440, height: 900 });
});
test.afterAll(async () => { await app?.close(); server.close(); });

const check = () => page.evaluate(() => (window as any).smoove.update.check());
const state = () => page.evaluate(() => (window as any).smoove.update.get());

test('updater: no release, up to date, available → notice → download → verified; tampering refused', async () => {
  test.setTimeout(120_000);
  // e2e runs never check by themselves
  await page.waitForTimeout(1500);
  expect(hits.length).toBe(0);
  expect((await state()).status).toBe('idle');

  // 1) nothing published yet (what the real repo answers today)
  scenario = { status: 404 };
  expect((await check()).status).toBe('no-release');
  expect(hits[0].ua).toBe(`Smoove/${CURRENT}`);

  // 2) same version → up to date, no notice
  scenario = { version: CURRENT };
  expect((await check()).status).toBe('up-to-date');
  await expect(page.locator('.update-bar')).toBeHidden();

  // 3) newer version → notice bar + chip; notes stay text
  scenario = { notes: 'Novidades:\n<img src=x onerror="window.__xss=1">' };
  const s3 = await check();
  expect(s3).toMatchObject({ status: 'available', latestVersion: NEXT, assetName: `Smoove-${NEXT}-win-x64.zip`, installType: 'zip', testServer: true });
  await expect(page.locator('.update-bar')).toBeVisible();
  await expect(page.locator('.update-bar')).toContainText(`Smoove ${NEXT} está disponível`);
  await expect(page.locator('.update-chip')).toContainText(NEXT);
  await page.screenshot({ path: '.shots/update-1-notice.png' });

  // the bar must not push the editor's timeline off screen
  const projects = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-upd-proj-'));
  makeFixture(projects, { seconds: 3, width: 1280, height: 720 });
  await page.evaluate((r) => (window as any).smoove.settings.update({ projectsRoot: r }), projects);
  await page.reload();
  await expect(page.locator('.update-bar')).toBeVisible();
  await page.click('.project');
  await page.waitForSelector('.stage-canvas canvas', { timeout: 15000 });
  await page.waitForTimeout(800);
  const vp = page.viewportSize()!;
  const tl = await page.locator('.timeline-wrap').boundingBox();
  const doc = await page.evaluate(() => ({ sh: document.documentElement.scrollHeight, ch: document.documentElement.clientHeight }));
  expect(tl && tl.y + tl.height).toBeLessThanOrEqual(vp.height);
  expect(doc.sh).toBeLessThanOrEqual(doc.ch);
  await page.screenshot({ path: '.shots/update-1b-editor-with-bar.png' });
  await page.click('.rail button:has-text("Início")');

  // "Atualizar" opens Ajustes → Atualizações and starts the download
  await page.click('.update-bar >> text=Atualizar');
  await expect(page.locator('#updates')).toBeVisible();
  await expect(page.locator('[data-testid=update-panel]')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  await expect(page.locator('.update-notes')).toContainText('<img src=x');
  expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
  await expect(page.locator('[data-testid=update-panel]')).toContainText('Download conferido (SHA-256)');
  await page.screenshot({ path: '.shots/update-2-ready.png' });
  // the verified file is the one the server sent
  const file = path.join(userData, 'updates', `Smoove-${NEXT}-win-x64.zip`);
  expect(sha(fs.readFileSync(file))).toBe(sha(ZIP));

  // 4) tampered sums → refused and discarded
  scenario = { wrongHash: true };
  expect((await check()).status).toBe('ready'); // a verified download is kept until used
  await page.evaluate(() => (window as any).smoove.update.cancel());
  fs.rmSync(path.join(userData, 'updates'), { recursive: true, force: true });
  const r4 = await page.evaluate(() => (window as any).smoove.update.install());
  expect(r4.status).toBe('download-error'); // the file vanished → must download again
  expect((await check()).status).toBe('available');
  const d4 = await page.evaluate(() => (window as any).smoove.update.download());
  expect(d4.status).toBe('download-error');
  expect(d4.message).toMatch(/SHA-256 não confere/);
  expect(fs.existsSync(file)).toBe(false);

  // 5) redirect to another origin → refused
  scenario = { redirectAway: true };
  const d5 = await page.evaluate(() => (window as any).smoove.update.download());
  expect(d5.status).toBe('download-error');
  expect(d5.message).toMatch(/Redirecionamento não permitido/);

  // "Depois" hides the bar for this version and remembers it
  scenario = {};
  await check();
  await page.click('.rail button:has-text("Início")');
  await expect(page.locator('.update-bar')).toBeVisible();
  await page.click('.update-bar >> text=Depois');
  await expect(page.locator('.update-bar')).toBeHidden();
  await expect(page.locator('.update-chip')).toBeVisible();
  const st = await page.evaluate(() => (window as any).smoove.settings.get());
  expect(st.updates.dismissed).toBe(NEXT);

  // nothing but the fake server was contacted
  expect(hits.every((h) => h.ua === `Smoove/${CURRENT}`)).toBe(true);
});
