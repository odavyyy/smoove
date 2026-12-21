/**
 * Ready-made cursor looks. Applying one writes every field it lists; the user
 * can then change any field on its own (and the picker shows "Personalizado").
 */
import type { CursorStyle } from '@shared/project';

export type CursorLook = Pick<CursorStyle,
  'shape' | 'size' | 'fill' | 'outline' | 'outlineWidth' | 'shadow' | 'glow' | 'smoothing' | 'speed' | 'interpolation' | 'tilt' | 'pressScale' | 'motionBlur' | 'wobble'>;

export interface CursorStylePreset { id: string; name: string; description: string; look: CursorLook }

export const CURSOR_STYLES: CursorStylePreset[] = [
  {
    id: 'classic', name: 'Clássico',
    description: 'Seta branca do Windows, movimento suavizado, sem efeitos.',
    look: {
      shape: 'arrow', size: 30, fill: '#ffffff', outline: '#111111', outlineWidth: 1.6,
      shadow: { enabled: true, color: 'rgba(0,0,0,0.45)', blur: 8, offsetX: 0, offsetY: 3 },
      glow: { enabled: false, color: '#7CF2C2', radius: 14 },
      smoothing: 0.55, speed: 1, interpolation: 'catmull', tilt: 0, pressScale: 0.85, motionBlur: 0, wobble: 0,
    },
  },
  {
    id: 'apple', name: 'Fluido (estilo Apple)',
    description: 'Seta arredondada escura com contorno branco, deslizando com rastro de movimento e uma balançada leve quando para.',
    look: {
      shape: 'macos', size: 34, fill: '#0d0d0f', outline: '#ffffff', outlineWidth: 2.4,
      shadow: { enabled: true, color: 'rgba(0,0,0,0.35)', blur: 10, offsetX: 0, offsetY: 4 },
      glow: { enabled: false, color: '#ffffff', radius: 14 },
      smoothing: 0.72, speed: 0.9, interpolation: 'catmull', tilt: 6, pressScale: 0.86, motionBlur: 0.7, wobble: 0.6,
    },
  },
  {
    id: 'minimal', name: 'Minimalista',
    description: 'Um ponto discreto, sem efeitos. Bom quando o cursor não é o foco.',
    look: {
      shape: 'dot', size: 26, fill: '#ffffff', outline: '#111111', outlineWidth: 1.6,
      shadow: { enabled: true, color: 'rgba(0,0,0,0.4)', blur: 6, offsetX: 0, offsetY: 2 },
      glow: { enabled: false, color: '#7CF2C2', radius: 14 },
      smoothing: 0.65, speed: 1, interpolation: 'catmull', tilt: 0, pressScale: 0.8, motionBlur: 0, wobble: 0,
    },
  },
  {
    id: 'spotlight', name: 'Destaque',
    description: 'Cursor grande com brilho, para tutoriais e vídeos vistos no celular.',
    look: {
      shape: 'arrowRound', size: 42, fill: '#ffffff', outline: '#111111', outlineWidth: 2,
      shadow: { enabled: true, color: 'rgba(0,0,0,0.45)', blur: 10, offsetX: 0, offsetY: 3 },
      glow: { enabled: true, color: '#7CF2C2', radius: 18 },
      smoothing: 0.6, speed: 1, interpolation: 'catmull', tilt: 4, pressScale: 0.85, motionBlur: 0.3, wobble: 0.25,
    },
  },
];

function same(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-6;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a as object);
    return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return String(a).toLowerCase() === String(b).toLowerCase();
}

/** Id of the style that matches the cursor exactly, or 'custom'. */
export function matchCursorStyle(c: CursorStyle): string {
  for (const s of CURSOR_STYLES) {
    if ((Object.keys(s.look) as Array<keyof CursorLook>).every((k) => same(s.look[k], c[k]))) return s.id;
  }
  return 'custom';
}

export function applyCursorStyle(c: CursorStyle, id: string): CursorStyle {
  const s = CURSOR_STYLES.find((x) => x.id === id);
  if (!s) return c;
  return { ...c, ...structuredClone(s.look) };
}
