/*
 * Screen capture engine.
 *
 * Derived from Mouse Studio (c) 2026 moego0, MIT License — main.js
 * (segment-per-pause recording, graceful 'q' stop, concat demuxer).
 * Modified for Smoove: Desktop Duplication (ddagrab) with GPU encoders and
 * zero-copy D3D11 frames, configurable fps/scale/region, short GOP for fast
 * seeking, automatic encoder fallback, and a real first-frame timestamp
 * estimated from FFmpeg's -progress output (the original started its clock at
 * spawn time, so cursor data led the video by the startup latency).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { run, ffmpegErrorSummary } from '../ffmpeg/run';
import { isVerbose, logger } from '../logger';
import { nowEpoch } from './clock';
import type { CaptureBackend } from './backend';

const log = logger('capture');

export interface CaptureTarget {
  /** Physical-pixel rect in virtual desktop coordinates. */
  rect: { x: number; y: number; w: number; h: number };
  /** ddagrab output index + rect relative to that output, when ddagrab can be used. */
  dda?: { outputIdx: number; offsetX: number; offsetY: number; fullOutput: boolean };
  label: string;
}

export interface CaptureOptions {
  ffmpeg: string;
  fps: number;
  /** Output scale (1 = native). */
  scale: number;
  backend: 'auto' | 'ddagrab' | 'gdigrab';
  /** Ordered H.264 encoder ids that passed the probe (hardware first). */
  encoders: string[];
  dir: string;
}

export interface SegmentInfo { file: string; epochStart: number; epochEnd: number; encoder: string; backend: 'ddagrab' | 'gdigrab' | 'cursor-only' }

const even = (n: number): number => { const r = Math.max(2, Math.round(n)); return r % 2 ? r - 1 : r; };

interface Plan { backend: 'ddagrab' | 'gdigrab'; encoder: string; args: string[] }

/** Build the FFmpeg command for one segment. Exported for tests. */
export function buildCaptureArgs(t: CaptureTarget, o: Pick<CaptureOptions, 'fps' | 'scale'>, backend: 'ddagrab' | 'gdigrab', encoder: string, out: string): string[] {
  const w = even(t.rect.w);
  const h = even(t.rect.h);
  const ow = even(w * o.scale);
  const oh = even(h * o.scale);
  const scaled = ow !== w || oh !== h;
  const fps = String(Math.round(o.fps));
  const gop = String(Math.round(o.fps)); // 1 s GOP → fast editor seeks
  const args = ['-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1', '-stats_period', '0.1'];
  const hwEnc = encoder === 'h264_nvenc' || encoder === 'h264_amf';

  if (backend === 'ddagrab' && t.dda) {
    const size = t.dda.fullOutput ? '' : `:video_size=${w}x${h}:offset_x=${t.dda.offsetX}:offset_y=${t.dda.offsetY}`;
    let vf = `ddagrab=output_idx=${t.dda.outputIdx}:draw_mouse=0:framerate=${fps}${size}`;
    // NVENC/AMF take D3D11 frames directly (zero-copy). Others need a download.
    if (!hwEnc || scaled) vf += ',hwdownload,format=bgra';
    if (scaled) vf += `,scale=${ow}:${oh}:flags=bicubic`;
    if (!hwEnc) vf += ',format=' + (encoder === 'h264_qsv' || encoder === 'h264_mf' ? 'nv12' : 'yuv420p');
    args.push('-f', 'lavfi', '-i', vf);
  } else {
    args.push('-f', 'gdigrab', '-draw_mouse', '0', '-framerate', fps,
      '-offset_x', String(t.rect.x), '-offset_y', String(t.rect.y), '-video_size', `${w}x${h}`, '-i', 'desktop');
    const filters = [scaled ? `scale=${ow}:${oh}:flags=bicubic` : '', `format=${encoder === 'h264_qsv' || encoder === 'h264_mf' ? 'nv12' : 'yuv420p'}`].filter(Boolean);
    args.push('-vf', filters.join(','));
  }

  switch (encoder) {
    case 'h264_nvenc': args.push('-c:v', 'h264_nvenc', '-preset', 'p4', '-tune', 'll', '-rc', 'vbr', '-cq', '19', '-b:v', '0', '-zerolatency', '1', '-bf', '0'); break;
    case 'h264_amf': args.push('-c:v', 'h264_amf', '-usage', 'lowlatency', '-quality', 'balanced', '-rc', 'cqp', '-qp_i', '18', '-qp_p', '20'); break;
    case 'h264_qsv': args.push('-c:v', 'h264_qsv', '-preset', 'veryfast', '-global_quality', '20', '-low_power', '0'); break;
    case 'h264_mf': args.push('-c:v', 'h264_mf', '-hw_encoding', '1', '-rate_control', 'quality', '-quality', '85', '-scenario', 'display_remoting'); break;
    default: args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-crf', '18', '-pix_fmt', 'yuv420p'); break;
  }
  // flush every packet: a crash loses at most the open fragment (1 GOP), not the I/O buffer
  args.push('-g', gop, '-r', fps, '-an', '-movflags', '+frag_keyframe+empty_moov', '-flush_packets', '1', '-y', out);
  return args;
}

const RECONNECT_MS = 15_000;

/** Errors after which Desktop Duplication can be reopened (the screen comes back). */
export function isRecoverableCaptureLoss(stderr: string): boolean {
  return /887a0026|DXGI_ERROR_ACCESS_LOST|887a0027|DXGI_ERROR_WAIT_TIMEOUT.*lost|887a0005|DXGI_ERROR_DEVICE_REMOVED|887a0007|DXGI_ERROR_DEVICE_RESET|80070005.*Duplicat/i.test(stderr);
}

/**
 * Recorder: one FFmpeg process per active stretch. Segments are fragmented MP4
 * so a crash mid-recording still leaves a playable file (recovery).
 */
/** FFmpeg implementation of CaptureBackend (see backend.ts). */
export class ScreenRecorder implements CaptureBackend {
  private proc: ChildProcess | null = null;
  private plan: Plan | null = null;
  private segStartEst = 0;
  private spawnEpoch = 0;
  private pendingFile = '';
  readonly segments: SegmentInfo[] = [];
  private stderr = '';
  onFatal: ((msg: string) => void) | null = null;
  /** Called when the capture was lost and is being reopened (true) or is back (false). */
  onReconnect: ((reconnecting: boolean) => void) | null = null;
  private reconnecting = false;
  private stopped = false;

  constructor(private target: CaptureTarget, private opts: CaptureOptions) {}

  private plans(): Plan[] {
    const out: Plan[] = [];
    const backends: Array<'ddagrab' | 'gdigrab'> = [];
    if (this.opts.backend !== 'gdigrab' && this.target.dda && process.platform === 'win32') backends.push('ddagrab');
    if (this.opts.backend !== 'ddagrab' || !this.target.dda) backends.push('gdigrab');
    const encs = this.opts.encoders.length ? this.opts.encoders : ['libx264'];
    for (const b of backends) for (const e of encs) out.push({ backend: b, encoder: e, args: [] });
    return out;
  }

  /** Start a segment, trying backend/encoder combinations until one keeps running. */
  async startSegment(): Promise<void> {
    if (!this.reconnecting) this.stopped = false;
    const file = path.join(this.opts.dir, `seg-${String(this.segments.length).padStart(3, '0')}.mp4`);
    const candidates = this.plan ? [this.plan] : this.plans();
    let lastErr = '';
    for (const p of candidates) {
      const args = buildCaptureArgs(this.target, this.opts, p.backend, p.encoder, file);
      const ok = await this.trySpawn(args, file);
      if (ok === true) { this.plan = { ...p, args }; log.info('segment started', { backend: p.backend, encoder: p.encoder, file, ...(isVerbose() ? { args } : {}) }); return; }
      lastErr = ok;
      log.warn('capture combination failed, trying next', { backend: p.backend, encoder: p.encoder, err: ok });
    }
    throw new Error(`Não foi possível iniciar a captura: ${lastErr}`);
  }

  /** Resolves true once the first frame is out, or an error string if FFmpeg died first. */
  private trySpawn(args: string[], file: string): Promise<true | string> {
    return new Promise((resolve) => {
      this.stderr = '';
      this.spawnEpoch = nowEpoch();
      this.segStartEst = Number.POSITIVE_INFINITY;
      const proc = spawn(this.opts.ffmpeg, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      if (proc.pid) captureWatchdog(proc.pid);
      let settled = false;
      let buf = '';
      const settle = (v: true | string) => { if (!settled) { settled = true; resolve(v); } };
      proc.stdout.on('data', (d: Buffer) => {
        const recv = nowEpoch();
        buf += d.toString();
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          const m = /^out_time_us=(\d+)/.exec(line);
          if (m) {
            const outUs = Number(m[1]);
            if (outUs > 0) {
              // first-frame epoch estimate: min over samples of (receive time − encoded time)
              this.segStartEst = Math.min(this.segStartEst, recv - outUs / 1000);
              settle(true);
            }
          }
        }
      });
      proc.stderr.on('data', (d: Buffer) => { this.stderr += d.toString(); if (this.stderr.length > 20000) this.stderr = this.stderr.slice(-10000); });
      proc.on('error', (e) => settle(e.message));
      proc.on('close', (code) => {
        if (!settled) settle(ffmpegErrorSummary(this.stderr) || `FFmpeg saiu com código ${code}`);
        else if (this.proc === proc) {
          // died while recording
          log.error('capture process exited unexpectedly', { code, err: ffmpegErrorSummary(this.stderr) });
          this.proc = null;
          this.finishSegment(proc);
          const err = ffmpegErrorSummary(this.stderr) || `A captura parou (código ${code}).`;
          if (isRecoverableCaptureLoss(this.stderr)) void this.reconnect(err);
          else this.onFatal?.(err);
        }
      });
      this.proc = proc;
      this.pendingFile = file;
      setTimeout(() => settle('Sem quadros após 6 s.'), 6000);
    }).then((r) => {
      if (r !== true) {
        try { this.proc?.kill('SIGKILL'); } catch { /* ignore */ }
        this.proc = null;
        try { fs.rmSync(file, { force: true }); } catch { /* ignore */ }
      }
      return r as true | string;
    });
  }

  private finishSegment(_proc: ChildProcess): void {
    const start = Number.isFinite(this.segStartEst) ? this.segStartEst : this.spawnEpoch;
    if (isVerbose()) log.debug('segment ended', { file: this.pendingFile, stderr: this.stderr.slice(-4000) });
    if (fs.existsSync(this.pendingFile)) {
      this.segments.push({ file: this.pendingFile, epochStart: start, epochEnd: nowEpoch(), encoder: this.plan?.encoder ?? '?', backend: this.plan?.backend ?? 'gdigrab' });
    }
    this.pendingFile = '';
  }

  /**
   * Windows took the screen away from Desktop Duplication (DXGI_ERROR_ACCESS_LOST:
   * UAC/lock screen, exclusive fullscreen, resolution/HDR change, Parsec, driver
   * reset). Reopen the capture in a new segment; the gap is handled like a short
   * pause. Gives up after RECONNECT_MS and reports a clear message.
   */
  private async reconnect(err: string): Promise<void> {
    if (this.reconnecting || this.stopped) return;
    this.reconnecting = true;
    this.onReconnect?.(true);
    log.warn('capture access lost, reconnecting', { err });
    const deadline = Date.now() + RECONNECT_MS;
    let last = err;
    try {
      while (!this.stopped && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 700));
        if (this.stopped) return;
        try {
          this.plan = null; // the screen may have changed: re-pick backend/encoder
          await this.startSegment();
          if (this.stopped) { this.reconnecting = false; await this.stopSegment(); return; }
          log.info('capture reconnected', { segment: this.segments.length });
          this.onReconnect?.(false);
          return;
        } catch (e) { last = (e as Error).message; }
      }
      if (!this.stopped) this.onFatal?.(`O Windows bloqueou a captura da tela e ela não voltou em ${RECONNECT_MS / 1000} s (tela protegida do Windows, jogo em tela cheia ou mudança de monitor/resolução). O que foi gravado até aqui está salvo. Detalhe: ${last}`);
    } finally { this.reconnecting = false; }
  }

  get recording(): boolean { return this.proc !== null || this.reconnecting; }

  /** Gracefully stop the running segment ('q' on stdin), killing it after 4 s. */
  stopSegment(): Promise<void> {
    if (this.reconnecting) this.stopped = true; // pause/stop while reopening: stop trying
    const proc = this.proc;
    if (!proc) return Promise.resolve();
    this.proc = null;
    return new Promise((resolve) => {
      const kill = setTimeout(() => { try { proc.kill('SIGKILL'); } catch { /* ignore */ } }, 4000);
      proc.once('close', () => { clearTimeout(kill); this.finishSegment(proc); resolve(); });
      try { proc.stdin?.write('q'); proc.stdin?.end(); } catch { try { proc.kill(); } catch { /* ignore */ } }
    });
  }

  /** The segment being written right now (for the crash-recovery lock). */
  get activeSegment(): { file: string; epochStart: number } | null {
    if (!this.proc || !this.pendingFile) return null;
    return { file: this.pendingFile, epochStart: Number.isFinite(this.segStartEst) ? this.segStartEst : this.spawnEpoch };
  }

  kill(): void { this.stopped = true; this.killProc(); }
  private killProc(): void { try { this.proc?.kill('SIGKILL'); } catch { /* ignore */ } this.proc = null; }

  /**
   * Join segments into one seekable MP4 (stream copy). Returns the real media
   * duration of each segment (from the files), so intervals can be corrected.
   */
  async concat(out: string): Promise<{ durations: number[] }> {
    if (!this.segments.length) throw new Error('Nenhum trecho gravado.');
    const durations = await Promise.all(this.segments.map((s) => mediaDuration(this.opts.ffmpeg, s.file)));
    const list = path.join(this.opts.dir, 'concat.txt');
    fs.writeFileSync(list, this.segments.map((s) => `file '${s.file.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
    // A display mode change mid-recording (reconnect) can leave segments with a
    // different size; stream copy would mix sizes in one file. Re-encode then,
    // fitting every segment to the first one's size.
    const infos = await Promise.all(this.segments.map((s) => mediaInfo(this.opts.ffmpeg, s.file)));
    const { width: W, height: H } = infos[0];
    const mixed = infos.some((i) => i.width !== W || i.height !== H);
    if (mixed) log.warn('segments differ in size, re-encoding the join', { sizes: infos.map((i) => `${i.width}x${i.height}`) });
    const codec = mixed
      ? ['-map', '0:v', '-vf', `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p']
      : ['-c', 'copy'];
    const r = await run(this.opts.ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, ...codec, '-movflags', '+faststart', '-y', out], { timeoutMs: 600000 });
    if (r.code !== 0) throw new Error('Falha ao unir os trechos: ' + ffmpegErrorSummary(r.stderr));
    return { durations };
  }
}

/** Duration (s) of a media file, via FFmpeg (no ffprobe in ffmpeg-static). */
export async function mediaDuration(ffmpeg: string, file: string): Promise<number> {
  const r = await run(ffmpeg, ['-hide_banner', '-nostdin', '-i', file, '-map', '0:v:0?', '-map', '0:a:0?', '-c', 'copy', '-f', 'null', '-'], { timeoutMs: 120000 });
  // last "time=HH:MM:SS.xx" in the progress line is the decoded duration
  const all = [...r.stderr.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
  if (all.length) {
    const m = all[all.length - 1];
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(r.stderr);
  return d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0;
}

/** Video stream dimensions via FFmpeg's input banner. */
export async function mediaInfo(ffmpeg: string, file: string): Promise<{ width: number; height: number; fps: number; duration: number; hasAudio: boolean }> {
  const r = await run(ffmpeg, ['-hide_banner', '-nostdin', '-i', file], { timeoutMs: 30000 });
  const v = /Stream #\S+.*Video: .*?(\d{2,5})x(\d{2,5})/.exec(r.stderr);
  const f = /(\d+(?:\.\d+)?) fps/.exec(r.stderr);
  const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(r.stderr);
  return {
    width: v ? Number(v[1]) : 0,
    height: v ? Number(v[2]) : 0,
    fps: f ? Number(f[1]) : 0,
    duration: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0,
    hasAudio: /Stream #\S+.*Audio:/.test(r.stderr),
  };
}

/**
 * If the app dies (crash, kill), Windows does not end child processes and
 * FFmpeg would keep capturing the screen. A tiny watchdog (Electron running as
 * Node) polls both PIDs: it kills FFmpeg when the app is gone, and exits by
 * itself when FFmpeg ends normally.
 */
export function captureWatchdog(childPid: number): void {
  const code = 'const [pp, cp] = process.argv.slice(1).map(Number);'
    + 'const alive = (p) => { try { process.kill(p, 0); return true; } catch { return false; } };'
    + 'const t = setInterval(() => { if (!alive(cp)) process.exit(0); if (!alive(pp)) { try { process.kill(cp); } catch {} process.exit(0); } }, 500);';
  try {
    const w = spawn(process.execPath, ['-e', code, String(process.pid), String(childPid)], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'ignore', windowsHide: true, detached: true,
    });
    w.unref();
  } catch (e) {
    log.warn('capture watchdog not started', (e as Error).message);
  }
}
