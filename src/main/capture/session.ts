/**
 * Recording session: owns the screen recorder + input tracker for one take,
 * receives the renderer's webcam/mic/system-audio chunks (streamed to disk as
 * they arrive, so a crash never loses more than ~1 s), and assembles the
 * project on stop. A `.recording` lock file with segment timing makes
 * interrupted sessions recoverable on next launch.
 */
import fs from 'node:fs';
import path from 'node:path';
import { BRANDING } from '@shared/branding';
import { PROJECT_SCHEMA, type ProjectManifest, type StreamInterval, type AudioStream, type VideoStream } from '@shared/project';
import { defaultEditState } from '@shared/defaults';
import { buildTracks, type RawClickIn, type RawMoveIn } from '@core/capture/tracks';
import { ScreenRecorder, mediaDuration, mediaInfo, type CaptureTarget } from './screen';
import { createCaptureBackend, type CaptureBackend } from './backend';
import { InputTracker } from './input';
import { nowEpoch } from './clock';
import { newProjectDir, saveManifest, writeJsonAtomic, makeThumbnail } from '../project/store';
import { run, ffmpegErrorSummary } from '../ffmpeg/run';
import { logger } from '../logger';

const log = logger('session');

export type MediaKind = 'webcam' | 'mic' | 'system';

export interface StartOptions {
  ffmpeg: string;
  target: CaptureTarget;
  fps: number;
  scale: number;
  backend: 'auto' | 'ddagrab' | 'gdigrab';
  encoders: string[];
  name: string;
  /** Only the mouse: no screen capture (see capture/cursoronly.ts). */
  cursorOnly?: boolean;
}

export interface FinalizeMedia {
  kind: MediaKind;
  intervals: StreamInterval[];
  width?: number;
  height?: number;
  deviceLabel?: string;
}

interface LockState {
  startedAt: string;
  name: string;
  target: CaptureTarget;
  fps: number;
  scale: number;
  segments: Array<{ file: string; epochStart: number }>;
}

export class RecordingSession {
  readonly id: string;
  private readonly startedAt = new Date().toISOString();
  readonly dir: string;
  private screen: CaptureBackend;
  private input = new InputTracker();
  private state: 'idle' | 'recording' | 'paused' | 'stopped' = 'idle';
  private chunkFiles = new Map<MediaKind, fs.WriteStream>();
  private inputLog: fs.WriteStream;
  private flushTimer: NodeJS.Timeout | null = null;
  private flushedMoves = 0;
  private flushedClicks = 0;
  private activeMs = 0;
  private stretchStart = 0;
  onFatal: ((msg: string) => void) | null = null;

  constructor(private opts: StartOptions) {
    const { id, dir } = newProjectDir(opts.name);
    this.id = id;
    this.dir = dir;
    fs.mkdirSync(path.join(dir, 'capture'), { recursive: true });
    this.screen = createCaptureBackend(opts.target, {
      ffmpeg: opts.ffmpeg, fps: opts.fps, scale: opts.scale, backend: opts.backend, encoders: opts.encoders, dir: path.join(dir, 'capture'), cursorOnly: opts.cursorOnly,
    });
    this.screen.onFatal = (m) => this.onFatal?.(m);
    this.inputLog = fs.createWriteStream(path.join(dir, 'capture', 'input.ndjson'), { flags: 'a' });
    this.writeLock();
  }

  private writeLock(): void {
    const lock: LockState = {
      startedAt: this.startedAt, name: this.opts.name, target: this.opts.target, fps: this.opts.fps, scale: this.opts.scale,
      segments: this.screen.segments.map((s) => ({ file: path.basename(s.file), epochStart: s.epochStart })),
    };
    const cur = this.screen.activeSegment;
    if (cur) lock.segments.push({ file: path.basename(cur.file), epochStart: cur.epochStart });
    writeJsonAtomic(path.join(this.dir, '.recording'), lock);
  }

  get status() {
    const elapsed = this.activeMs + (this.state === 'recording' ? nowEpoch() - this.stretchStart : 0);
    return { state: this.state, elapsedMs: elapsed, id: this.id, dir: this.dir };
  }

  async start(): Promise<void> {
    this.input.start();
    try {
      await this.screen.startSegment();
    } catch (e) {
      this.input.stop();
      this.cleanupFailed();
      throw e;
    }
    this.state = 'recording';
    this.stretchStart = nowEpoch();
    this.writeLock();
    this.flushTimer = setInterval(() => { this.flushInput(); if (this.state === 'recording') this.writeLock(); }, 1000);
  }

  /** Append new input events to the NDJSON log (crash safety). */
  private flushInput(): void {
    const moves = this.input.moves;
    const clicks = this.input.clicks;
    const lines: string[] = [];
    for (; this.flushedMoves < moves.length; this.flushedMoves++) lines.push(JSON.stringify({ m: moves[this.flushedMoves] }));
    for (; this.flushedClicks < clicks.length; this.flushedClicks++) lines.push(JSON.stringify({ c: clicks[this.flushedClicks] }));
    if (lines.length) this.inputLog.write(lines.join('\n') + '\n');
  }

  async pause(): Promise<void> {
    if (this.state !== 'recording') return;
    this.input.pause();
    await this.screen.stopSegment();
    this.activeMs += nowEpoch() - this.stretchStart;
    this.state = 'paused';
    this.writeLock();
  }

  async resume(): Promise<void> {
    if (this.state !== 'paused') return;
    await this.screen.startSegment();
    this.input.resume();
    this.stretchStart = nowEpoch();
    this.state = 'recording';
    this.writeLock();
  }

  appendChunk(kind: MediaKind, data: Buffer): void {
    let ws = this.chunkFiles.get(kind);
    if (!ws) {
      ws = fs.createWriteStream(path.join(this.dir, 'capture', `${kind}.webm`), { flags: 'a' });
      this.chunkFiles.set(kind, ws);
    }
    ws.write(data);
  }

  /** Stop capture and build the project. `media` describes the renderer-recorded streams. */
  async stop(media: FinalizeMedia[]): Promise<ProjectManifest> {
    if (this.state === 'recording') {
      await this.screen.stopSegment();
      this.activeMs += nowEpoch() - this.stretchStart;
    }
    this.state = 'stopped';
    if (this.flushTimer) clearInterval(this.flushTimer);
    const raw = this.input.stop();
    this.flushInput();
    await new Promise<void>((r) => this.inputLog.end(r));
    await Promise.all([...this.chunkFiles.values()].map((ws) => new Promise<void>((r) => ws.end(r))));
    return assembleProject({
      dir: this.dir, id: this.id, name: this.opts.name, ffmpeg: this.opts.ffmpeg, target: this.opts.target,
      fps: this.opts.fps, scale: this.opts.scale, screen: this.screen, moves: raw.moves, clicks: raw.clicks,
      hookRate: raw.hookRate, media,
    });
  }

  /** App is quitting mid-recording: stop processes but keep files for recovery. */
  interrupt(): void {
    if (this.flushTimer) clearInterval(this.flushTimer);
    this.input.stop();
    this.flushInput();
    this.inputLog.end();
    this.screen.kill();
    for (const ws of this.chunkFiles.values()) ws.end();
  }

  /** Abort: kill everything and remove the project folder. */
  abort(): void {
    if (this.flushTimer) clearInterval(this.flushTimer);
    this.input.stop();
    this.screen.kill();
    for (const ws of this.chunkFiles.values()) ws.destroy();
    this.inputLog.destroy();
    this.cleanupFailed();
  }

  private cleanupFailed(): void {
    try { fs.rmSync(this.dir, { recursive: true, force: true }); } catch (e) { log.warn('cleanup failed', (e as Error).message); }
  }
}

interface AssembleInput {
  dir: string; id: string; name: string; ffmpeg: string; target: CaptureTarget; fps: number; scale: number;
  screen: Pick<CaptureBackend, 'segments' | 'concat'>;
  moves: RawMoveIn[]; clicks: RawClickIn[]; hookRate: number; media: FinalizeMedia[];
}

async function assembleProject(a: AssembleInput): Promise<ProjectManifest> {
  const screenRel = 'media/screen.mp4';
  const { durations } = await a.screen.concat(path.join(a.dir, screenRel));
  // Intervals from the *real* segment durations, anchored at each segment's first-frame epoch.
  const intervals: StreamInterval[] = [];
  let media = 0;
  a.screen.segments.forEach((s, i) => {
    const d = durations[i] || (s.epochEnd - s.epochStart) / 1000;
    intervals.push({ epochStart: s.epochStart, epochEnd: s.epochStart + d * 1000, mediaStart: media });
    media += d;
  });
  const info = await mediaInfo(a.ffmpeg, path.join(a.dir, screenRel));
  const duration = media;
  const outScale = info.width && a.target.rect.w ? info.width / (Math.round(a.target.rect.w / 2) * 2) : a.scale;
  const tracks = buildTracks(a.moves, a.clicks, intervals, a.target.rect, outScale);
  writeJsonAtomic(path.join(a.dir, 'tracks/cursor.json'), tracks.cursor);
  writeJsonAtomic(path.join(a.dir, 'tracks/clicks.json'), tracks.clicks);

  const manifest: ProjectManifest = {
    schema: PROJECT_SCHEMA,
    id: a.id,
    name: a.name,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    app: { name: BRANDING.productName, version: BRANDING.version },
    recording: {
      screen: {
        file: screenRel, intervals, width: info.width, height: info.height, fps: a.fps, duration,
        backend: a.screen.segments[0]?.backend ?? 'gdigrab', encoder: a.screen.segments[0]?.encoder ?? '?',
        region: a.target.rect, sourceLabel: a.target.label,
      },
      tracks: { cursor: 'tracks/cursor.json', clicks: 'tracks/clicks.json' },
      inputRate: Math.round(a.hookRate),
    },
    edit: defaultEditState(duration),
  };

  for (const m of a.media) {
    const src = path.join(a.dir, 'capture', `${m.kind}.webm`);
    if (!fs.existsSync(src) || fs.statSync(src).size < 1024) { log.warn('media stream missing/empty', m.kind); continue; }
    try {
      if (m.kind === 'webcam') {
        const out = 'media/webcam.mp4';
        // seekable, short-GOP H.264 for frame-exact decoding; audio dropped (mic is its own stream)
        const r = await run(a.ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-fflags', '+genpts', '-i', src,
          '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-g', '15', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-y', path.join(a.dir, out)], { timeoutMs: 1800000 });
        if (r.code !== 0) throw new Error(ffmpegErrorSummary(r.stderr));
        const wi = await mediaInfo(a.ffmpeg, path.join(a.dir, out));
        const vs: VideoStream = { file: out, intervals: fixIntervals(m.intervals, wi.duration), width: wi.width || m.width || 0, height: wi.height || m.height || 0, deviceLabel: m.deviceLabel };
        manifest.recording.webcam = vs;
      } else {
        const out = `media/${m.kind}.webm`;
        // remux: MediaRecorder output has no cues/duration; this makes it seekable
        const r = await run(a.ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-fflags', '+genpts', '-i', src, '-vn', '-c:a', 'copy', '-y', path.join(a.dir, out)], { timeoutMs: 600000 });
        if (r.code !== 0) throw new Error(ffmpegErrorSummary(r.stderr));
        const dur = await mediaDuration(a.ffmpeg, path.join(a.dir, out));
        const as: AudioStream = { file: out, intervals: fixIntervals(m.intervals, dur), deviceLabel: m.deviceLabel };
        manifest.recording[m.kind] = as;
      }
    } catch (e) {
      log.error(`failed to finalize ${m.kind}`, (e as Error).message);
    }
  }

  saveManifest(a.dir, manifest);
  await makeThumbnail(a.ffmpeg, a.dir, screenRel, Math.min(1, duration / 2));
  // keep raw capture files out of the way only after everything succeeded
  // the project is complete now: drop the recovery lock first, then try to clean up
  fs.rmSync(path.join(a.dir, '.recording'), { force: true });
  try {
    fs.rmSync(path.join(a.dir, 'capture'), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (e) { log.warn('could not clean capture dir (will stay until next cleanup)', (e as Error).message); }
  log.info('project assembled', { dir: a.dir, duration, segments: intervals.length, webcam: !!manifest.recording.webcam, mic: !!manifest.recording.mic });
  return manifest;
}

/**
 * MediaRecorder intervals come from wall-clock marks; scale them so their total
 * equals the real decoded duration (corrects encoder start latency/drift).
 */
export function fixIntervals(iv: StreamInterval[], realDuration: number): StreamInterval[] {
  if (!iv.length || !(realDuration > 0)) return iv;
  const total = iv.reduce((s, x) => s + (x.epochEnd - x.epochStart) / 1000, 0);
  if (!(total > 0)) return iv;
  const k = realDuration / total;
  let media = 0;
  return iv.map((x) => {
    const len = ((x.epochEnd - x.epochStart) / 1000) * k;
    const out = { epochStart: x.epochStart, epochEnd: x.epochStart + len * 1000, mediaStart: media };
    media += len;
    return out;
  });
}

/** Recover a session interrupted by a crash: join the segments + replay the input log. */
export async function recoverSession(dir: string, ffmpeg: string): Promise<ProjectManifest> {
  const lock = JSON.parse(fs.readFileSync(path.join(dir, '.recording'), 'utf8')) as LockState;
  const capDir = path.join(dir, 'capture');
  const segFiles = fs.readdirSync(capDir).filter((f) => /^seg-\d+\.mp4$/.test(f)).sort();
  if (!segFiles.length) throw new Error('Nenhum trecho de vídeo para recuperar.');
  const segments = segFiles.map((f, i) => ({
    file: path.join(capDir, f),
    epochStart: lock.segments.find((s) => s.file === f)?.epochStart ?? (lock.segments[i]?.epochStart ?? Date.parse(lock.startedAt)),
    epochEnd: 0, encoder: '?', backend: 'gdigrab' as const,
  }));
  const fake = new ScreenRecorder(lock.target, { ffmpeg, fps: lock.fps, scale: lock.scale, backend: 'auto', encoders: [], dir: capDir });
  fake.segments.push(...segments);
  const moves: RawMoveIn[] = [];
  const clicks: RawClickIn[] = [];
  try {
    for (const line of fs.readFileSync(path.join(capDir, 'input.ndjson'), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const o = JSON.parse(line);
      if (o.m) moves.push(o.m); else if (o.c) clicks.push(o.c);
    }
  } catch { /* partial line at crash */ }
  const media: FinalizeMedia[] = [];
  for (const kind of ['webcam', 'mic', 'system'] as MediaKind[]) {
    if (fs.existsSync(path.join(capDir, `${kind}.webm`))) {
      // no reliable marks after a crash: assume it started with the first segment
      media.push({ kind, intervals: [{ epochStart: segments[0].epochStart, epochEnd: segments[0].epochStart + 1, mediaStart: 0 }] });
    }
  }
  const m = await assembleProject({ dir, id: path.basename(dir), name: `${lock.name} (recuperado)`, ffmpeg, target: lock.target, fps: lock.fps, scale: lock.scale, screen: fake, moves, clicks, hookRate: 0, media });
  return m;
}
