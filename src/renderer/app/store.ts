/**
 * Editor store: one EditState, snapshot undo/redo, debounced autosave.
 * Live changes (slider drags) update state without a history entry; the
 * snapshot from before the first live change is pushed on commit().
 */
import type { EditState, LoadedProject } from '@shared/project';
import type { ProjectUrls } from '../../preload/index';

const MAX_HISTORY = 200;

/** 'live': a gesture in progress (slider drag); 'edit': a finished change. */
export type ChangeReason = 'live' | 'edit' | 'project' | 'history';
export type Listener = (why: ChangeReason) => void;

export class EditorStore {
  project: LoadedProject;
  urls: ProjectUrls;
  edit: EditState;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private pendingBase: string | null = null;
  private listeners = new Set<Listener>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  saving: Promise<unknown> = Promise.resolve();
  version = 0;

  constructor(project: LoadedProject, urls: ProjectUrls) {
    this.project = project;
    this.urls = urls;
    this.edit = structuredClone(project.manifest.edit);
  }

  get dir(): string { return this.project.dir; }
  get canUndo(): boolean { return this.undoStack.length > 0 || this.pendingBase !== null; }
  get canRedo(): boolean { return this.redoStack.length > 0; }

  subscribe(fn: Listener): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit(why: ChangeReason): void { this.version++; for (const l of this.listeners) l(why); }

  /** Apply a change. `live` = part of a continuous gesture (no history entry yet). */
  update(fn: (e: EditState) => void, live = false): void {
    if (this.pendingBase === null) this.pendingBase = JSON.stringify(this.edit);
    fn(this.edit);
    if (!live) this.commit();
    else this.emit('live');
  }

  /** Close a gesture: push the pre-gesture snapshot onto the undo stack. */
  commit(): void {
    if (this.pendingBase !== null) {
      if (this.pendingBase !== JSON.stringify(this.edit)) {
        this.undoStack.push(this.pendingBase);
        if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
        this.redoStack = [];
      }
      this.pendingBase = null;
    }
    this.emit('edit');
    this.scheduleSave();
  }

  undo(): void {
    this.commit();
    const prev = this.undoStack.pop();
    if (!prev) return;
    this.redoStack.push(JSON.stringify(this.edit));
    this.edit = JSON.parse(prev);
    this.emit('history');
    this.scheduleSave();
  }
  redo(): void {
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push(JSON.stringify(this.edit));
    this.edit = JSON.parse(next);
    this.emit('history');
    this.scheduleSave();
  }

  /** Replace analysis tracks (face/vad) after they are computed. */
  setProject(p: Partial<LoadedProject>): void {
    Object.assign(this.project, p);
    this.emit('project');
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => { void this.flush(); }, 600);
  }
  flush(): Promise<unknown> {
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    const snapshot = structuredClone(this.edit);
    this.saving = this.saving.then(() => window.smoove.projects.saveEdit(this.dir, snapshot)).catch((e) => console.error('save failed', e));
    return this.saving;
  }
}

// ------------------------------------------------------------------ paths
export function getPath(obj: unknown, path: string): unknown {
  let o = obj as Record<string, unknown> | undefined;
  for (const k of path.split('.')) { if (o == null) return undefined; o = o[k] as Record<string, unknown>; }
  return o;
}
export function setPath(obj: unknown, path: string, value: unknown): void {
  const keys = path.split('.');
  let o = obj as Record<string, unknown>;
  for (const k of keys.slice(0, -1)) o = o[k] as Record<string, unknown>;
  o[keys[keys.length - 1]] = value;
}
