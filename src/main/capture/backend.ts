/**
 * The contract every screen-capture implementation follows, so the recording
 * session never depends on how frames are grabbed.
 *
 * Today the only implementation is FFmpeg (`screen.ts`: Desktop Duplication →
 * NVENC/x264, GDI as fallback). The planned native module (Rust + napi-rs,
 * Windows Graphics Capture, see docs/ARCHITECTURE.md → "Decisão de stack")
 * only has to implement this interface and be added to `createCaptureBackend`.
 *
 * Rules an implementation must keep:
 *  - one file per segment (pause = segment end), fragmented MP4 written
 *    continuously, so a crash loses at most the last fragment;
 *  - `epochStart` of each segment is the wall-clock time (capture/clock.ts) of
 *    its first frame, which is what lines video up with mouse and audio;
 *  - the cursor is never drawn into the frames (it is re-rendered from data);
 *  - `concat` joins the segments into one file and returns their durations.
 */
import type { CaptureTarget, SegmentInfo } from './screen';
import { ScreenRecorder } from './screen';
import { CursorOnlyBackend } from './cursoronly';

export type CaptureBackendId = 'ddagrab' | 'gdigrab' | 'wgc';

export interface CaptureBackend {
  readonly segments: SegmentInfo[];
  /** The segment being written now (for the crash-recovery lock). */
  readonly activeSegment: { file: string; epochStart: number } | null;
  readonly recording: boolean;
  /** Called when capture dies mid-segment (device lost, encoder crash…). */
  onFatal: ((msg: string) => void) | null;
  /** Start a new segment; resolves once the first frame is written. */
  startSegment(): Promise<void>;
  /** Finish the current segment cleanly. */
  stopSegment(): Promise<void>;
  /** Abort immediately; files on disk are kept for recovery. */
  kill(): void;
  concat(out: string): Promise<{ durations: number[] }>;
}

export interface CaptureBackendOptions {
  ffmpeg: string;
  fps: number;
  scale: number;
  backend: 'auto' | CaptureBackendId;
  encoders: string[];
  dir: string;
  /** Record only the mouse (no screen frames). */
  cursorOnly?: boolean;
}

export function createCaptureBackend(target: CaptureTarget, opts: CaptureBackendOptions): CaptureBackend {
  if (opts.cursorOnly) return new CursorOnlyBackend(target, opts);
  if (opts.backend === 'wgc') {
    // Not built yet: refuse clearly instead of silently using something else.
    throw new Error('A captura nativa (Windows Graphics Capture) ainda não foi implementada. Use "Automático" em Ajustes → Backend de captura.');
  }
  return new ScreenRecorder(target, { ...opts, backend: opts.backend });
}
