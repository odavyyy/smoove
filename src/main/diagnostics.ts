/**
 * "Testar encoders e gerar relatório": runs one real encode per encoder (120
 * frames of 1280×720, enough to measure fps), the two capture backends, and
 * collects system/GPU/FFmpeg facts into one anonymised .txt in
 * <userData>/diagnostics. Nothing is sent anywhere: the user opens the folder
 * and shares the file by hand.
 */
import { app, screen } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ENCODERS } from '@core/export/encoders';
import { formatReport, type DiagCapture, type DiagData, type DiagEncoder } from '@core/diag/report';
import { compiledEncoders, testEncode } from './ffmpeg/probe';
import { run, ffmpegErrorSummary } from './ffmpeg/run';
import { currentLogFile, logger } from './logger';

const log = logger('diag');

const UNTESTED: Record<string, string> = {
  amd: 'Ainda não testado em hardware AMD pelo desenvolvedor. Este relatório serve justamente para isso.',
  intel: 'Ainda não testado em hardware Intel pelo desenvolvedor.',
};

async function gpus(): Promise<DiagData['gpus']> {
  if (process.platform !== 'win32') return [];
  const ps = "Get-CimInstance Win32_VideoController | Select-Object Name,AdapterCompatibility,DriverVersion,@{n='DriverDate';e={if($_.DriverDate){$_.DriverDate.ToString('yyyy-MM-dd')}}} | ConvertTo-Json -Compress";
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeoutMs: 20000 });
  try {
    const j = JSON.parse(r.stdout.trim() || '[]');
    return (Array.isArray(j) ? j : [j]).map((g: Record<string, string>) => ({ name: g.Name ?? '?', vendor: g.AdapterCompatibility ?? '', driver: g.DriverVersion ?? '', driverDate: g.DriverDate ?? undefined }));
  } catch {
    log.warn('gpu query failed', r.stderr.slice(0, 300));
    return [];
  }
}

async function captureTest(ffmpeg: string, name: string, input: string[]): Promise<DiagCapture> {
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', ...input, '-frames:v', '3', '-f', 'null', '-'];
  const t0 = Date.now();
  const r = await run(ffmpeg, args, { timeoutMs: 15000 });
  const ok = r.code === 0 && !r.timedOut;
  return { name, ok, args, ms: Date.now() - t0, reason: ok ? undefined : (r.timedOut ? 'Não respondeu em 15 s.' : ffmpegErrorSummary(r.stderr)), stderr: r.stderr };
}

export async function runDiagnostics(ffmpeg: string, devBuild: boolean, onProgress: (done: number, total: number, label: string) => void): Promise<string> {
  const list = ENCODERS.filter((e) => e.platforms.includes(process.platform as 'win32'));
  const total = list.length + 3;
  let done = 0;
  const step = (label: string) => onProgress(++done, total, label);

  const ver = await run(ffmpeg, ['-hide_banner', '-version'], { timeoutMs: 10000 });
  const compiled = await compiledEncoders(ffmpeg);
  const gpuList = await gpus();
  step('Sistema e GPU');

  // one at a time: the fps figures are only comparable without contention
  const encoders: DiagEncoder[] = [];
  for (const enc of list) {
    const base = { id: enc.id, label: enc.label, codec: enc.codec, vendor: enc.vendor, hardware: enc.hardware, untestedNote: UNTESTED[enc.vendor] };
    if (!compiled.has(enc.id)) {
      encoders.push({ ...base, compiled: false, ok: false, args: [], exitCode: null, ms: 0, frames: 0, stderr: '' });
    } else {
      const t = await testEncode(ffmpeg, enc, false, 120, '1280x720');
      let tenBit: DiagEncoder['tenBit'];
      if (t.ok && enc.pix10 && enc.pix10 !== enc.pix8) {
        const t10 = await testEncode(ffmpeg, enc, true);
        tenBit = { ok: t10.ok, reason: t10.reason };
      }
      encoders.push({ ...base, compiled: true, ok: t.ok, args: t.args, exitCode: t.code, ms: t.ms, frames: t.frames, reason: t.reason, stderr: t.stderr, tenBit });
    }
    step(enc.id);
  }

  const capture: DiagCapture[] = [];
  if (process.platform === 'win32') {
    capture.push(await captureTest(ffmpeg, 'Desktop Duplication (ddagrab)', ['-f', 'lavfi', '-i', 'ddagrab=output_idx=0:draw_mouse=0:framerate=30']));
    step('ddagrab');
    capture.push(await captureTest(ffmpeg, 'GDI (gdigrab)', ['-f', 'gdigrab', '-framerate', '30', '-i', 'desktop']));
    step('gdigrab');
  }

  let logTail: string[] = [];
  const lf = currentLogFile();
  try { if (lf && fs.existsSync(lf)) logTail = fs.readFileSync(lf, 'utf8').split(/\r?\n/).slice(-300); } catch { /* ignore */ }

  const data: DiagData = {
    app: { name: app.getName(), version: app.getVersion(), devBuild, electron: process.versions.electron, chrome: process.versions.chrome },
    createdAt: new Date().toLocaleString('pt-BR'),
    system: { os: `${os.version()} ${os.release()}`, arch: os.arch(), cpu: os.cpus()[0]?.model?.trim() ?? '?', cores: os.cpus().length, ramGb: Math.round(os.totalmem() / 2 ** 30) },
    gpus: gpuList,
    displays: screen.getAllDisplays().map((d) => ({ size: `${Math.round(d.size.width * d.scaleFactor)}×${Math.round(d.size.height * d.scaleFactor)}`, scale: d.scaleFactor, primary: d.id === screen.getPrimaryDisplay().id })),
    ffmpeg: {
      path: ffmpeg,
      version: ver.stdout.split(/\r?\n/).slice(0, 3).join('\n'),
      hwEncoders: [...compiled].filter((e) => /nvenc|amf|qsv|_mf$|vaapi|videotoolbox/.test(e)).sort(),
    },
    encoders, capture, logTail,
  };
  let user = '';
  try { user = os.userInfo().username; } catch { /* ignore */ }
  const text = formatReport(data, { home: os.homedir(), user, host: os.hostname() });
  const dir = path.join(app.getPath('userData'), 'diagnostics');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const file = path.join(dir, `smoove-diagnostico-${stamp}.txt`);
  fs.writeFileSync(file, '\ufeff' + text, 'utf8');
  log.info('diagnostic report written', { file: path.basename(file), ok: encoders.filter((e) => e.ok).length, failed: encoders.filter((e) => e.compiled && !e.ok).length });
  return file;
}
