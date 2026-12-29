/** Types shared across main / preload / renderers for IPC payloads. */
import type { EditState, LoadedProject } from './project';
import type { ExportSettings } from '../core/export/encoders';

export interface VisionAssetUrls { wasmBase: string; faceModel: string; segModel: string; available: boolean }

export interface ExportJob {
  jobId: string;
  project: LoadedProject;
  edit: EditState;
  settings: ExportSettings;
  encoderId: string;
  fallbackReason?: string;
  ffmpeg: string;
  outPath: string;
  tmpDir: string;
  appName: string;
  /** The user turned the video card off: no GPU colour conversion. */
  noGpu?: boolean;
  assets: VisionAssetUrls;
  /** Absolute paths. */
  media: { screen: string; webcam?: string; mic?: string; system?: string; music?: string };
  /** Export only this output-time range (seconds), for quick previews. */
  range?: { start: number; end: number };
}

export type ExportPhase = 'preparing' | 'audio' | 'rendering' | 'finalizing' | 'done' | 'error' | 'cancelled';

export interface ExportProgress {
  jobId: string;
  phase: ExportPhase;
  frame: number;
  totalFrames: number;
  renderFps: number;
  encodeFps?: number;
  speed?: string;
  etaSec: number;
  elapsedSec: number;
  message?: string;
  outPath?: string;
  encoder?: string;
  decoderHw?: string;
  fallbackReason?: string;
  bytes?: number;
  /** Average ms per frame for each pipeline stage (final event only). */
  stagesMs?: Record<string, number>;
  /** Filled by main: resource usage while exporting. */
  cpuPercent?: number;
  memMB?: number;
  gpu?: { util: number; encoder: number; memMB: number; name: string } | null;
}

export interface RecordingStatus {
  state: 'idle' | 'countdown' | 'recording' | 'paused' | 'stopping';
  elapsedMs: number;
  projectId?: string;
  error?: string;
}
