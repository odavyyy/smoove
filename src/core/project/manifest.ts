/** Manifest validation, defaults back-fill and schema migration. */
import { PROJECT_SCHEMA, type EditState, type ProjectManifest } from '@shared/project';
import { defaultEditState } from '@shared/defaults';
import { readAnnotations } from '../annotations';

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends Array<infer U> ? U[] : T[K] extends object ? DeepPartial<T[K]> : T[K] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Deep merge: values from `patch` override `base`; arrays are replaced, not merged. Unknown keys in patch are dropped. */
export function deepMerge<T>(base: T, patch: unknown): T {
  if (!isObj(base) || !isObj(patch)) return (patch === undefined ? base : (patch as T));
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in out)) {
      // optional keys that exist in the type but not in defaults (e.g. imageDataUrl, speedEnd)
      if (v !== undefined) out[k] = v;
      continue;
    }
    const b = out[k];
    if (v === undefined) continue;
    if (isObj(b) && isObj(v)) out[k] = deepMerge(b, v);
    else if (typeof b === typeof v || b === undefined || b === null) out[k] = v;
  }
  return out as T;
}

/**
 * Fixes values written by Smoove ≤ 0.1.1 in an `edit` block (project or preset, possibly partial):
 *  - click effect size: the slider saved 10..200 where the model expects 0.1..2;
 *  - click sounds that were replaced by better ones.
 */
export function migrateLook<T>(edit: T): T {
  if (!isObj(edit) || !isObj(edit.cursor)) return edit;
  const c = edit.cursor;
  for (const k of ['clickLeft', 'clickRight', 'clickMiddle']) {
    const s = c[k];
    if (isObj(s) && typeof s.size === 'number' && s.size >= 10) s.size /= 100;
  }
  const renamed: Record<string, string> = { mechanical: 'mouse', tactile: 'trackpad' };
  if (isObj(c.sound) && typeof c.sound.preset === 'string') c.sound.preset = renamed[c.sound.preset] ?? c.sound.preset;
  return edit;
}

export class ManifestError extends Error {}

/** Validate + migrate + back-fill a parsed project.json. Throws ManifestError with a readable reason. */
export function normalizeManifest(raw: unknown): ProjectManifest {
  if (!isObj(raw)) throw new ManifestError('project.json não é um objeto JSON.');
  const schema = typeof raw.schema === 'number' ? raw.schema : 0;
  if (schema > PROJECT_SCHEMA) {
    throw new ManifestError(`Projeto criado por uma versão mais nova (esquema ${schema}); atualize o Smoove.`);
  }
  const rec = raw.recording;
  if (!isObj(rec) || !isObj(rec.screen)) throw new ManifestError('Projeto sem a gravação de tela.');
  const screen = rec.screen as Record<string, unknown>;
  if (typeof screen.file !== 'string') throw new ManifestError('Arquivo da tela ausente no projeto.');
  const duration = typeof screen.duration === 'number' && screen.duration > 0 ? screen.duration : 0;
  // schema 0 → 1: older drafts had no `edit` block (nothing else to migrate yet)
  const edit = deepMerge<EditState>(defaultEditState(duration), migrateLook(raw.edit ?? {}));
  if (!edit.segments.length) edit.segments = defaultEditState(duration).segments;
  edit.annotations = readAnnotations(edit.annotations, duration);
  const m = raw as unknown as ProjectManifest;
  return { ...m, schema: PROJECT_SCHEMA, edit };
}
