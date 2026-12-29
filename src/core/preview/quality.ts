/**
 * How finely the editor preview is drawn. Only the preview: the export always
 * renders at full size with every sample.
 */
export type PreviewQuality = 'auto' | 'high' | 'medium' | 'low' | 'minimum';
/** 0 = full; each step draws fewer pixels and fewer 3D camera samples. */
export const LEVELS = [
  { id: 'high', label: 'Alta', scale: 1, samples: 24 },
  { id: 'medium', label: 'Média', scale: 0.7, samples: 12 },
  { id: 'low', label: 'Baixa', scale: 0.5, samples: 8 },
  { id: 'minimum', label: 'Mínima', scale: 0.35, samples: 8 },
] as const;

export const QUALITY_OPTIONS: ReadonlyArray<[PreviewQuality, string]> = [['auto', 'Automática'], ...LEVELS.map((l): [PreviewQuality, string] => [l.id, l.label])];

export function parseQuality(v: unknown): PreviewQuality {
  return QUALITY_OPTIONS.some(([id]) => id === v) ? (v as PreviewQuality) : 'auto';
}

/** Draws at most about 60 frames per second, evenly, whatever the monitor's rate (120, 144, 240 Hz). */
export const MIN_FRAME_MS = 12.9;

/** Below this many frames per second the playback looks like it stutters. */
const SLOW_FPS = 45;
/** Lowering has to help at least this much, otherwise the slowness is elsewhere (decoding, disk). */
const WORTH = 1.1;

/** Picks the level from the measured playback speed. Only goes down, so it never flickers between levels. */
export class AutoQuality {
  level = 0;
  private before: number | null = null;
  private settled = false;

  /** One second of playback at `fps`. Returns true when the level changed. */
  sample(fps: number): boolean {
    if (this.settled) return false;
    if (this.before !== null && fps < this.before * WORTH) {
      this.level--;
      this.settled = true;
      return true;
    }
    this.before = null;
    if (fps >= SLOW_FPS || this.level === LEVELS.length - 1) return false;
    this.before = fps;
    this.level++;
    return true;
  }

  reset(): void { this.level = 0; this.before = null; this.settled = false; }
}
