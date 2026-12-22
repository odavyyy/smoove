/**
 * Presets: named partial bundles of edit / export / recording settings.
 * Built-ins are read-only; user presets are saved by the main process and can
 * be exported/imported as `.smoove-preset.json`.
 */
import type { EditState } from '@shared/project';
import type { ExportSettings } from '../export/encoders';
import { deepMerge, migrateLook, type DeepPartial } from './manifest';
import { CURSOR_STYLES } from '../cursor/styles';

export interface RecordingSettings {
  fps: number;
  /** Output scale of the captured screen: 1 = native. */
  scale: number;
  captureBackend: 'auto' | 'ddagrab' | 'gdigrab';
  includeSystemAudio: boolean;
  countdown: number;
  livePreview: boolean;
  /** Record only the mouse (movement and clicks), not the screen. */
  cursorOnly?: boolean;
}

export interface Preset {
  kind: 'smoove-preset';
  version: 1;
  id: string;
  name: string;
  description: string;
  builtIn?: boolean;
  edit?: DeepPartial<EditState>;
  export?: DeepPartial<ExportSettings>;
  recording?: Partial<RecordingSettings>;
}

export const BUILTIN_PRESETS: Preset[] = [
  {
    kind: 'smoove-preset', version: 1, id: 'builtin-apple', builtIn: true,
    name: 'Fluido (estilo Apple)',
    description: 'Cursor arredondado com rastro de movimento e balanço ao parar; zoom mais lento e suave.',
    edit: {
      cursor: { ...CURSOR_STYLES.find((x) => x.id === 'apple')!.look },
      zoom: { motion: { inSpeed: 1.2, outSpeed: 0.9, smoothing: 0.65 } },
      canvas: { radius: 18, shadow: { enabled: true, blur: 60, opacity: 0.45 } },
    },
  },
  {
    kind: 'smoove-preset', version: 1, id: 'builtin-demo', builtIn: true,
    name: 'Demonstração de software',
    description: 'Zoom por movimento e clique, cursor suave, sem webcam.',
    edit: {
      zoom: { enabled: true, motion: { enabled: true, zoom: 1.8 }, click: { enabled: true } },
      cursor: { smoothing: 0.6, size: 32 },
      webcam: { enabled: false },
    },
  },
  {
    kind: 'smoove-preset', version: 1, id: 'builtin-tutorial', builtIn: true,
    name: 'Tutorial',
    description: 'Zoom mais forte nos cliques, cursor grande com brilho e som de clique.',
    edit: {
      zoom: { motion: { zoom: 2, dwell: 0.4 }, click: { left: { enabled: true, zoom: 2.3, hold: 1.8 } } },
      cursor: { size: 38, glow: { enabled: true }, sound: { enabled: true, preset: 'soft' } },
    },
  },
  {
    kind: 'smoove-preset', version: 1, id: 'builtin-presentation', builtIn: true,
    name: 'Apresentação',
    description: 'Movimentos lentos e discretos; zoom só quando o mouse para.',
    edit: {
      zoom: { motion: { enabled: false }, idle: { enabled: true, after: 1.5, action: 'zoomIn', zoom: 1.6 }, click: { enabled: false } },
      cursor: { smoothing: 0.8, shape: 'dot' },
    },
  },
  {
    kind: 'smoove-preset', version: 1, id: 'builtin-webcam', builtIn: true,
    name: 'Gravação com webcam',
    description: 'Webcam circular com rastreamento facial e zoom ao falar.',
    edit: {
      webcam: {
        enabled: true, shape: 'circle', size: 0.28,
        faceTracking: { enabled: true }, voiceZoom: { enabled: true }, voiceGlow: { enabled: true },
      },
    },
  },
  {
    kind: 'smoove-preset', version: 1, id: 'builtin-nowebcam', builtIn: true,
    name: 'Gravação sem webcam',
    description: 'Apenas tela e áudio.',
    edit: { webcam: { enabled: false } },
  },
  {
    kind: 'smoove-preset', version: 1, id: 'builtin-4k', builtIn: true,
    name: 'Vídeo 4K',
    description: 'Exporta 3840×2160 a 60 fps em HEVC de alta qualidade.',
    export: { container: 'mp4', codec: 'hevc', width: 3840, height: 2160, fps: 60, video: { rateControl: 'quality', quality: 85, speed: 'quality' } },
    recording: { fps: 60 },
  },
  {
    kind: 'smoove-preset', version: 1, id: 'builtin-social', builtIn: true,
    name: 'Redes sociais (vertical)',
    description: '9:16, 1080×1920: a gravação enche a tela e acompanha o cursor, com a webcam no topo.',
    edit: {
      canvas: { aspect: '9:16', fit: 'cover', padding: 0, radius: 0 },
      // filling a vertical frame already magnifies the screen about three times
      zoom: { motion: { zoom: 1.3 }, click: { left: { zoom: 1.4 }, double: { zoom: 1.6 } } },
      webcam: { x: 0.5, y: 0.16, size: 0.22 },
    },
    export: { container: 'mp4', codec: 'h264', width: 1080, height: 1920, fps: 30, video: { rateControl: 'quality', quality: 74 } },
  },
];

export function applyPresetToEdit(edit: EditState, p: Preset): EditState {
  // cuts and annotations belong to this recording: never touched by presets
  const { segments, annotations } = edit;
  return { ...deepMerge(edit, p.edit ?? {}), segments, annotations };
}

export class PresetError extends Error {}

/** Validate an imported preset file. Strips unknown top-level keys. */
export function parsePreset(raw: unknown): Preset {
  if (typeof raw !== 'object' || raw === null) throw new PresetError('Arquivo de preset inválido.');
  const r = raw as Record<string, unknown>;
  if (r.kind !== 'smoove-preset') throw new PresetError('Não é um preset do Smoove (campo "kind").');
  if (r.version !== 1) throw new PresetError(`Versão de preset não suportada: ${String(r.version)}.`);
  if (typeof r.name !== 'string' || !r.name.trim()) throw new PresetError('Preset sem nome.');
  const obj = (v: unknown) => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v : undefined);
  // `segments`, `annotations` and manual keyframes are project-specific — never imported via presets
  const edit = migrateLook(obj(r.edit)) as Preset['edit'];
  if (edit) { delete (edit as Record<string, unknown>).segments; delete (edit as Record<string, unknown>).annotations; if (edit.zoom) delete (edit.zoom as Record<string, unknown>).manual; }
  return {
    kind: 'smoove-preset', version: 1,
    id: typeof r.id === 'string' && r.id ? r.id : `user-${Date.now().toString(36)}`,
    name: r.name.trim().slice(0, 80),
    description: typeof r.description === 'string' ? r.description.slice(0, 300) : '',
    edit,
    export: obj(r.export) as Preset['export'],
    recording: obj(r.recording) as Preset['recording'],
  };
}

/**
 * A user preset from the project being edited: the whole look (canvas, cursor,
 * clicks, zoom, webcam, audio, voice) without what belongs to this recording
 * only (cuts, annotations and manual zoom keyframes). Saving with the name of an existing
 * user preset replaces it (same id).
 */
export function presetFromEdit(edit: EditState, name: string, existing: readonly Preset[], exportSettings?: DeepPartial<ExportSettings>): Preset {
  const clean = name.trim().replace(/\s+/g, ' ').slice(0, 80);
  if (!clean) throw new PresetError('Dê um nome para a predefinição.');
  const { segments: _segments, annotations: _annotations, ...rest } = structuredClone(edit);
  const look = rest as DeepPartial<EditState>;
  if (look.zoom) delete (look.zoom as Record<string, unknown>).manual;
  const same = presetNamed(existing, clean);
  return {
    kind: 'smoove-preset', version: 1,
    id: same?.id ?? `user-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: clean,
    description: 'Salva no editor: fundo, cursor, cliques, zoom, webcam e áudio.',
    edit: look,
    ...(exportSettings ? { export: exportSettings } : {}),
  };
}

/** The user preset with this name (case-insensitive), if any: saving would replace it. */
export function presetNamed(existing: readonly Preset[], name: string): Preset | undefined {
  const n = name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
  return existing.find((p) => !p.builtIn && p.name.toLocaleLowerCase('pt-BR') === n);
}
