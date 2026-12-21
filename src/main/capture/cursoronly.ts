/**
 * "Só o mouse": records nothing from the screen. Only the input hook runs
 * (the session's InputTracker), which is far lighter than capturing frames.
 * The project still needs a screen track for the editor and the timeline, so
 * on stop this writes a flat placeholder video of the same size and duration
 * (a solid colour compresses to almost nothing and encodes very fast). The
 * export then draws just the cursor on a transparent background.
 */
import path from 'node:path';
import type { CaptureBackend } from './backend';
import type { CaptureTarget, SegmentInfo } from './screen';
import { nowEpoch } from './clock';
import { run, ffmpegErrorSummary } from '../ffmpeg/run';

/** Background of the placeholder video; the editor shows it behind the cursor. */
export const CURSOR_ONLY_PLACEHOLDER = '0x1b1e24';

const even = (n: number): number => Math.max(2, Math.round(n) - (Math.round(n) % 2));

/** FFmpeg args for the placeholder: flat colour, short GOP so seeking stays exact. */
export function placeholderArgs(w: number, h: number, fps: number, seconds: number, out: string): string[] {
  return ['-hide_banner', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=${CURSOR_ONLY_PLACEHOLDER}:s=${even(w)}x${even(h)}:r=${fps}`,
    '-t', seconds.toFixed(3), '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'stillimage', '-g', String(Math.max(1, Math.round(fps))), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-y', out];
}

export class CursorOnlyBackend implements CaptureBackend {
  readonly segments: SegmentInfo[] = [];
  private active: { file: string; epochStart: number } | null = null;
  onFatal: ((msg: string) => void) | null = null;

  constructor(private target: CaptureTarget, private opts: { ffmpeg: string; fps: number; scale: number; dir: string }) {}

  get activeSegment() { return this.active; }
  get recording() { return !!this.active; }

  async startSegment(): Promise<void> {
    this.active = { file: path.join(this.opts.dir, `seg-${this.segments.length}.none`), epochStart: nowEpoch() };
  }

  async stopSegment(): Promise<void> {
    if (!this.active) return;
    this.segments.push({ file: this.active.file, epochStart: this.active.epochStart, epochEnd: nowEpoch(), encoder: 'nenhum (só o mouse)', backend: 'cursor-only' });
    this.active = null;
  }

  kill(): void { void this.stopSegment(); }

  async concat(out: string): Promise<{ durations: number[] }> {
    const durations = this.segments.map((s) => Math.max(0.1, (s.epochEnd - s.epochStart) / 1000));
    const total = durations.reduce((a, b) => a + b, 0);
    const w = this.target.rect.w * this.opts.scale;
    const h = this.target.rect.h * this.opts.scale;
    const r = await run(this.opts.ffmpeg, placeholderArgs(w, h, this.opts.fps, total, out), { timeoutMs: 1800000 });
    if (r.code !== 0) throw new Error('Falha ao criar o vídeo de referência da gravação só do mouse: ' + ffmpegErrorSummary(r.stderr));
    return { durations };
  }
}
