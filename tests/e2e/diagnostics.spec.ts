/** "Testar encoders e gerar relatório": real run, file content and anonymisation. */
import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('generates an anonymised encoder diagnostic report', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-ud-'));
  const app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`] });
  const page = await app.firstWindow();
  await page.waitForSelector('.rail');
  const steps: string[] = [];
  await page.exposeFunction('__step', (l: string) => steps.push(l));
  await page.evaluate(() => (window as any).smoove.diag.onProgress((p: any) => (window as any).__step(p.label)));
  const { file } = await page.evaluate(() => (window as any).smoove.diag.run());
  expect(path.dirname(file)).toBe(path.join(userData, 'diagnostics'));
  const text = fs.readFileSync(file, 'utf8');
  fs.mkdirSync('.shots', { recursive: true });
  fs.copyFileSync(file, '.shots/diagnostico.txt');
  for (const s of ['RESUMO', 'SISTEMA', 'FFMPEG', 'TESTE DE CADA ENCODER', 'TESTE DE CAPTURA', 'h264_amf', 'Comando: ffmpeg', 'não testado em hardware AMD'.replace('não testado em hardware AMD', 'Ainda não testado em hardware AMD')]) expect(text).toContain(s);
  expect(text).toMatch(/✔ h264_nvenc .* fps/);
  expect(text).toMatch(/GPU: .*NVIDIA/i);
  // nothing personal
  const user = os.userInfo().username;
  expect(text.toLowerCase()).not.toContain(os.homedir().toLowerCase());
  expect(text.toLowerCase()).not.toContain(os.hostname().toLowerCase());
  expect(new RegExp(`\\b${user}\\b`, 'i').test(text)).toBe(false);
  expect(steps.length).toBeGreaterThan(10);
  // UI section is there and its buttons exist
  await page.click('.rail button:has-text("Ajustes")');
  await page.waitForSelector('button:has-text("Testar encoders e gerar relatório")');
  await page.waitForSelector('button:has-text("Abrir pasta do relatório")');
  await app.close();
});
