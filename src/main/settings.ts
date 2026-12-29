/** App settings persisted as JSON in userData. */
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { RecordingSettings } from '@core/project/presets';
import type { ExportSettings } from '@core/export/encoders';
import { deepMerge } from '@core/project/manifest';
import type { PreviewQuality } from '@core/preview/quality';
import { writeJsonAtomic } from './project/store';

export interface AppSettings {
  ffmpegPath: string;
  projectsRoot: string;
  exportFolder: string;
  hotkeys: { toggleRecord: string; togglePause: string; cancel: string };
  recording: RecordingSettings & { webcamId: string; micId: string; webcamQuality: '480p' | '720p' | '1080p' };
  export: ExportSettings;
  ui: { reduceMotion: boolean; showPerf: boolean };
  preview: { quality: PreviewQuality };
  /** enabled: takes effect at the next start (Chromium decides before opening a window). */
  gpu: { enabled: boolean };
  privacy: { analyzeFacesLocally: boolean };
  /** autoCheck: look for a new version at startup and every 6 h (one GET to api.github.com). dismissed: version the user chose to skip the notice for. */
  updates: { autoCheck: boolean; dismissed: string };
}

export function defaultSettings(): AppSettings {
  return {
    ffmpegPath: '',
    projectsRoot: '',
    exportFolder: '',
    hotkeys: { toggleRecord: 'CommandOrControl+Shift+R', togglePause: 'CommandOrControl+Shift+P', cancel: 'CommandOrControl+Shift+X' },
    recording: { fps: 60, scale: 1, captureBackend: 'auto', includeSystemAudio: false, countdown: 3, livePreview: false, cursorOnly: false, webcamId: '', micId: '', webcamQuality: '720p' },
    export: {
      container: 'mp4', codec: 'h264', encoder: 'auto', width: 1920, height: 1080, fps: 60,
      video: { rateControl: 'quality', quality: 74, bitrateKbps: 12000, speed: 'balanced', tenBit: false, gop: 0 },
      audio: { codec: 'aac', bitrateKbps: 192, sampleRate: 48000, channels: 2 },
      metadata: { title: '', author: '', comment: '' },
      gif: { fps: 15, width: 960, dither: 'sierra2_4a', loop: true },
    },
    ui: { reduceMotion: false, showPerf: true },
    preview: { quality: 'auto' },
    gpu: { enabled: true },
    privacy: { analyzeFacesLocally: true },
    updates: { autoCheck: true, dismissed: '' },
  };
}

let current: AppSettings | null = null;
const file = () => path.join(app.getPath('userData'), 'settings.json');

export function getSettings(): AppSettings {
  if (current) return current;
  let raw: unknown = {};
  try { raw = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { /* first run */ }
  current = deepMerge(defaultSettings(), raw);
  return current;
}

export function updateSettings(patch: unknown): AppSettings {
  current = deepMerge(getSettings(), patch);
  writeJsonAtomic(file(), current);
  return current;
}
