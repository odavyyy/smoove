import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { EditState, LoadedProject, ProjectManifest, StreamInterval } from '@shared/project';
import type { ExportProgress } from '@shared/ipc';
import type { ExportSettings } from '@core/export/encoders';
import type { Preset } from '@core/project/presets';
import type { UpdateState } from '@core/update/release';

type Off = () => void;
function on<T>(channel: string, cb: (v: T) => void): Off {
  const fn = (_e: IpcRendererEvent, v: T) => cb(v);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
}
const inv = <T>(ch: string, ...a: unknown[]) => ipcRenderer.invoke(ch, ...a) as Promise<T>;

export interface SourceItem { id: string; name: string; displayId: string; kind: 'display' | 'window'; thumbnail: string; icon: string }
export interface ProjectUrls { screen: string; webcam: string | null; mic: string | null; system: string | null; music: string | null }

const api = {
  app: {
    info: () => inv<Record<string, unknown>>('app:info'),
    openExternal: (url: string) => inv('app:openExternal', url),
    showItem: (p: string) => inv('app:showItem', p),
    openPath: (p: string) => inv('app:openPath', p),
    openLogs: () => inv('app:openLogs'),
    /** Closes the app and opens it again (the portable version only closes). */
    restart: () => inv('app:restart'),
    gpu: () => inv<{ name: string; compatible: boolean; enabled: boolean; active: boolean; canRestart: boolean }>('gpu:get'),
  },
  settings: {
    get: () => inv<Record<string, unknown>>('settings:get'),
    update: (patch: unknown) => inv<{ settings: Record<string, unknown>; hotkeyFailures: string[] }>('settings:update', patch),
  },
  update: {
    get: () => inv<UpdateState | null>('update:get'),
    check: () => inv<UpdateState | null>('update:check'),
    download: () => inv<UpdateState | null>('update:download'),
    cancel: () => inv('update:cancel'),
    install: () => inv<UpdateState | null>('update:install'),
    openPage: () => inv('update:openPage'),
    onState: (cb: (s: UpdateState) => void) => on('update:state', cb),
  },
  diag: {
    run: () => inv<{ file: string }>('diag:run'),
    openFolder: (file = '') => inv('diag:openFolder', file),
    onProgress: (cb: (p: { done: number; total: number; label: string }) => void) => on('diag:progress', cb),
  },
  probe: {
    get: (force = false) => inv<unknown>('probe:get', force),
    onProgress: (cb: (p: { done: number; total: number }) => void) => on('probe:progress', cb),
    onReady: (cb: (p: unknown) => void) => on('probe:ready', cb),
  },
  sources: { list: () => inv<SourceItem[]>('sources:list') },
  region: {
    pick: () => inv<{ x: number; y: number; w: number; h: number } | null>('region:pick'),
    done: (r: { x: number; y: number; w: number; h: number } | null) => ipcRenderer.send('region:done', r),
  },
  media: { requestAccess: (kinds: Array<'camera' | 'microphone'>) => inv<boolean>('media:access', kinds) },
  rec: {
    start: (o: unknown) => inv<{ id: string; dir: string; rect: { x: number; y: number; w: number; h: number }; dda: boolean }>('rec:start', o),
    pause: () => inv('rec:pause'),
    resume: () => inv('rec:resume'),
    stop: (media: Array<{ kind: 'webcam' | 'mic' | 'system'; intervals: StreamInterval[]; width?: number; height?: number; deviceLabel?: string }>) =>
      inv<{ dir: string; manifest: ProjectManifest }>('rec:stop', media),
    cancel: () => inv('rec:cancel'),
    status: () => inv<{ state: string; elapsedMs: number } | null>('rec:status'),
    chunk: (kind: 'webcam' | 'mic' | 'system', data: ArrayBuffer) => ipcRenderer.send('rec:chunk', kind, data),
    onFatal: (cb: (msg: string) => void) => on('rec:fatal', cb),
    onHotkey: (cb: (action: string) => void) => on('hotkey', cb),
  },
  hud: {
    action: (a: string) => ipcRenderer.send('hud:action', a),
    status: () => inv<{ state: string; elapsedMs: number } | null>('hud:status'),
    onState: (cb: (s: unknown) => void) => on('hud:state', cb),
  },
  projects: {
    list: () => inv<Array<Record<string, unknown>>>('projects:list'),
    load: (dir: string) => inv<{ project: LoadedProject; urls: ProjectUrls }>('projects:load', dir),
    saveEdit: (dir: string, edit: EditState) => inv('projects:saveEdit', dir, edit),
    saveTrack: (dir: string, kind: 'face' | 'vad', data: unknown) => inv<string>('projects:saveTrack', dir, kind, data),
    setOffset: (dir: string, kind: 'webcam' | 'mic' | 'system', offset: number) => inv('projects:setOffset', dir, kind, offset),
    rename: (dir: string, name: string) => inv('projects:rename', dir, name),
    trash: (dir: string) => inv('projects:trash', dir),
    recover: (dir: string) => inv<{ dir: string; manifest: ProjectManifest }>('projects:recover', dir),
    openFolder: () => inv('projects:openFolder'),
  },
  /** Main-process epoch clock (ms), synchronous so round-trip is minimal. */
  clockNow: () => ipcRenderer.sendSync('clock:now') as number,
  analysis: {
    pcm: (dir: string, rel: string) => inv<ArrayBuffer>('analysis:pcm', dir, rel),
    /** Loudest sample (0..255) of every 10 ms. */
    peaks: (dir: string, rel: string) => inv<Uint8Array>('analysis:peaks', dir, rel),
    /** When the recorded screen changed; saved with the project. */
    screen: (dir: string) => inv<Array<{ start: number; end: number }>>('analysis:screen', dir),
    onScreenProgress: (cb: (f: number) => void) => on('analysis:screenProgress', cb),
  },
  presets: {
    list: () => inv<Preset[]>('presets:list'),
    save: (p: Preset) => inv<Preset>('presets:save', p),
    remove: (id: string) => inv('presets:delete', id),
    exportFile: (p: Preset) => inv<string | null>('presets:exportFile', p),
    importFile: () => inv<Preset | null>('presets:importFile'),
  },
  files: { pick: (kind: 'audio' | 'image' | 'ffmpeg' | 'folder') => inv<{ path: string; url: string } | null>('files:pick', kind) },
  export: {
    chooseOutput: (name: string, container: ExportSettings['container']) => inv<string | null>('export:chooseOutput', name, container),
    start: (req: { dir: string; edit: EditState; settings: ExportSettings; outPath: string; range?: { start: number; end: number } }) =>
      inv<{ jobId: string; encoder: string; fallbackReason?: string }>('export:start', req),
    cancel: () => inv('export:cancel'),
    onProgress: (cb: (p: ExportProgress) => void) => on('export:progress', cb),
  },
  ffmpeg: { validate: (p: string) => inv<string | null>('ffmpeg:validate', p) },
};

export type SmooveApi = typeof api;
contextBridge.exposeInMainWorld('smoove', api);
