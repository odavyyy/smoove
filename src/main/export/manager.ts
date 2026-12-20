/**
 * Export manager (main process): picks the encoder from the probe, opens the
 * hidden render worker window, relays progress to the UI with resource usage,
 * and handles cancel. One export at a time.
 */
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { app, BrowserWindow, ipcMain } from 'electron';
import type { ExportJob, ExportProgress } from '@shared/ipc';
import { run } from '../ffmpeg/run';
import { logger } from '../logger';

const log = logger('export');

interface Active { job: ExportJob; win: BrowserWindow; sender: Electron.WebContents; monitor: NodeJS.Timeout; last: ExportProgress | null; gpu: ExportProgress['gpu'] }
let active: Active | null = null;
let nvsmi: string | null | undefined;

async function gpuUsage(): Promise<ExportProgress['gpu']> {
  if (nvsmi === null) return null;
  const bin = nvsmi ?? 'nvidia-smi';
  const r = await run(bin, ['--query-gpu=utilization.gpu,utilization.encoder,memory.used,name', '--format=csv,noheader,nounits'], { timeoutMs: 3000 });
  if (r.code !== 0) { nvsmi = null; return null; }
  nvsmi = bin;
  const [util, enc, mem, ...name] = r.stdout.split('\n')[0].split(',').map((x) => x.trim());
  return { util: Number(util), encoder: Number(enc), memMB: Number(mem), name: name.join(',') };
}

export function exportActive(): boolean { return active !== null; }

export function startExport(job: ExportJob, sender: Electron.WebContents, preloadDir: string, rendererUrl: (page: string) => { url?: string; file?: string }): void {
  if (active) throw new Error('Já existe uma exportação em andamento.');
  const win = new BrowserWindow({
    show: false, width: 400, height: 300,
    webPreferences: {
      preload: path.join(preloadDir, 'worker.js'),
      contextIsolation: false, // see preload/worker.ts — own content only
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      offscreen: false,
    },
  });
  const target = rendererUrl('worker.html');
  if (target.url) void win.loadURL(target.url); else void win.loadFile(target.file!);
  const monitor = setInterval(async () => {
    if (!active) return;
    const pid = active.win.webContents.getOSProcessId();
    const metrics = app.getAppMetrics();
    const m = metrics.find((x) => x.pid === pid);
    active.gpu = await gpuUsage();
    if (active.last) {
      sender.send('export:progress', { ...active.last, cpuPercent: m?.cpu.percentCPUUsage, memMB: m ? m.memory.workingSetSize / 1024 : undefined, gpu: active.gpu });
    }
  }, 1000);
  active = { job, win, sender, monitor, last: null, gpu: null };
  win.webContents.once('did-finish-load', () => win.webContents.send('worker:job', job));
  win.on('closed', () => { if (active?.win === win) finish(); });
  log.info('export started', { out: job.outPath, encoder: job.encoderId, size: `${job.settings.width}x${job.settings.height}@${job.settings.fps}` });
}

function finish(): void {
  if (!active) return;
  clearInterval(active.monitor);
  const w = active.win;
  active = null;
  if (!w.isDestroyed()) w.destroy();
}

export function cancelExport(): void {
  if (!active) return;
  active.win.webContents.send('worker:cancel');
  // the worker reports 'cancelled'; force-close if it doesn't within 5 s
  const w = active.win;
  setTimeout(() => { if (!w.isDestroyed()) { log.warn('worker did not stop; destroying'); try { fs.rmSync(active?.job.outPath ?? '', { force: true }); } catch { /* ignore */ } finish(); } }, 5000);
}

export function registerExportIpc(): void {
  ipcMain.on('worker:progress', (e, p: ExportProgress) => {
    if (!active || e.sender !== active.win.webContents) return;
    active.last = p;
    active.sender.send('export:progress', { ...p, gpu: active.gpu });
    if (p.phase === 'done' || p.phase === 'cancelled') {
      log.info(`export ${p.phase}`, { frames: p.frame, secs: p.elapsedSec.toFixed(1), fps: p.renderFps.toFixed(1) });
      finish();
    }
  });
  ipcMain.on('worker:error', (e, p: { jobId: string; message: string }) => {
    if (!active || e.sender !== active.win.webContents) return;
    log.error('export failed', p.message);
    active.sender.send('export:progress', { ...(active.last ?? {}), jobId: p.jobId, phase: 'error', message: p.message });
    finish();
  });
  ipcMain.on('worker:log', (_e, msg: string) => log.debug(String(msg).slice(0, 2000)));
}

export function exportTmpDir(): string {
  const d = path.join(os.tmpdir(), 'smoove-export');
  fs.mkdirSync(d, { recursive: true });
  return d;
}
