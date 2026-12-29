import path from 'node:path';
import fs from 'node:fs';
import { app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, screen, session, shell, systemPreferences } from 'electron';
import { BRANDING } from '@shared/branding';
import type { EditState, ProjectManifest } from '@shared/project';
import type { ExportJob, VisionAssetUrls } from '@shared/ipc';
import type { ExportSettings } from '@core/export/encoders';
import { encoderInfo, FILE_EXT, transparentFormat } from '@core/export/encoders';
import { BUILTIN_PRESETS, parsePreset, type Preset } from '@core/project/presets';
import { initLogger, logger, logDirectory, setVerbose, isVerbose } from './logger';
import { runDiagnostics } from './diagnostics';
import { resolveFfmpeg } from './ffmpeg/path';
import { probeEncoders, loadCachedProbe, pickEncoder, type ProbeReport } from './ffmpeg/probe';
import { run } from './ffmpeg/run';
import { audioPeaks, screenActivity } from './analysis';
import { registerSchemePrivileges, handleMediaProtocol, allowPath, mediaUrl } from './protocol';
import { getSettings, updateSettings } from './settings';
import { listProjects, loadProject, saveManifest, projectsRoot, renameProject, trashProject, setProjectsRoot, writeJsonAtomic } from './project/store';
import { RecordingSession, recoverSession, type FinalizeMedia, type MediaKind } from './capture/session';
import { resolveTarget, physicalDisplays, prewarmCapture, invalidateCaptureCache, type SourceSpec } from './capture/targets';
import { hookAvailable } from './capture/input';
import { nowEpoch } from './capture/clock';
import { startExport, cancelExport, registerExportIpc, exportTmpDir, exportActive } from './export/manager';
import { Updater, isPortable } from './updater';
import { applyGpuSetting, gpuActive, gpuStatus } from './gpu';
import { RELEASES_PAGE } from '@core/update/release';
import { clampFps } from '@shared/fps';

registerSchemePrivileges();
app.setAppUserModelId(BRANDING.appId);
applyGpuSetting();

const log = logger('main');
let mainWin: BrowserWindow | null = null;
let hudWin: BrowserWindow | null = null;
let probeCache: ProbeReport | null = null;
let rec: RecordingSession | null = null;

const preloadDir = path.join(__dirname, '../preload');

function rendererTarget(page: string): { url?: string; file?: string } {
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) return { url: `${process.env.ELECTRON_RENDERER_URL}/${page}` };
  return { file: path.join(__dirname, '../renderer', page) };
}
function load(win: BrowserWindow, page: string, query?: Record<string, string>): void {
  const t = rendererTarget(page);
  if (t.url) void win.loadURL(t.url + (query ? `?${new URLSearchParams(query)}` : ''));
  else void win.loadFile(t.file!, { query });
}

function resourcesDir(): string {
  return app.isPackaged ? process.resourcesPath : path.join(__dirname, '../../resources');
}
function visionAssets(): VisionAssetUrls {
  const wasmDir = app.isPackaged ? path.join(process.resourcesPath, 'mediapipe-wasm') : path.join(__dirname, '../../node_modules/@mediapipe/tasks-vision/wasm');
  const models = path.join(resourcesDir(), 'models');
  allowPath(wasmDir);
  allowPath(models);
  const face = path.join(models, 'blaze_face_short_range.tflite');
  const seg = path.join(models, 'selfie_segmenter.tflite');
  return {
    wasmBase: mediaUrl(wasmDir).replace(/%5C/gi, '/'),
    faceModel: mediaUrl(face), segModel: mediaUrl(seg),
    available: fs.existsSync(face) && fs.existsSync(seg) && fs.existsSync(path.join(wasmDir, 'vision_wasm_internal.wasm')),
  };
}

function createMainWindow(): void {
  mainWin = new BrowserWindow({
    width: 1440, height: 900, minWidth: 980, minHeight: 640,
    title: BRANDING.productName,
    backgroundColor: BRANDING.colors.bg,
    show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0E0F13', symbolColor: '#C9CED8', height: 40 },
    icon: path.join(resourcesDir(), 'icon.png'),
    webPreferences: { preload: path.join(preloadDir, 'index.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false },
  });
  mainWin.once('ready-to-show', () => mainWin?.show());
  mainWin.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) void shell.openExternal(url); return { action: 'deny' }; });
  mainWin.on('closed', () => { mainWin = null; });
  load(mainWin, 'index.html');
}

// ---------------------------------------------------------------------------
// FFmpeg + encoders
// ---------------------------------------------------------------------------
/** Test builds (npm run dist:dev) set smooveDevBuild in the packaged package.json. */
function isDevBuild(): boolean {
  try { return !!JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8')).smooveDevBuild; } catch { return false; }
}
let diagRunning = false;

async function ffmpegPath(): Promise<string> {
  const ff = await resolveFfmpeg(getSettings().ffmpegPath || undefined);
  if (!ff) throw new Error('FFmpeg não encontrado. Instale as dependências (npm install) ou defina o caminho em Configurações.');
  return ff.path;
}

async function gpuKey(): Promise<string> {
  try {
    const info = (await app.getGPUInfo('basic')) as { gpuDevice?: Array<{ vendorId: number; deviceId: number; driverVersion?: string }> };
    return (info.gpuDevice ?? []).map((g) => `${g.vendorId}:${g.deviceId}:${g.driverVersion ?? ''}`).join('|');
  } catch { return 'unknown'; }
}

async function getProbe(force = false, onProgress?: (d: number, t: number) => void): Promise<ProbeReport> {
  const ff = await resolveFfmpeg(getSettings().ffmpegPath || undefined);
  if (!ff) throw new Error('FFmpeg não encontrado.');
  const key = `${ff.path}|${ff.version}|${await gpuKey()}`;
  const file = path.join(app.getPath('userData'), 'encoder-probe.json');
  if (!force) {
    if (probeCache?.key === key) return probeCache;
    const c = loadCachedProbe(file, key);
    if (c) { probeCache = c; return c; }
  }
  probeCache = await probeEncoders(ff.path, key, onProgress);
  writeJsonAtomic(file, probeCache);
  return probeCache;
}

// ---------------------------------------------------------------------------
// Hotkeys
// ---------------------------------------------------------------------------
function registerHotkeys(): string[] {
  globalShortcut.unregisterAll();
  const hk = getSettings().hotkeys;
  const failed: string[] = [];
  const bind = (acc: string, action: string) => {
    if (!acc) return;
    try { if (!globalShortcut.register(acc, () => mainWin?.webContents.send('hotkey', action))) failed.push(acc); } catch { failed.push(acc); }
  };
  bind(hk.toggleRecord, 'toggleRecord');
  bind(hk.togglePause, 'togglePause');
  bind(hk.cancel, 'cancel');
  if (failed.length) log.warn('hotkeys not registered (in use by another app?)', failed);
  return failed;
}

// ---------------------------------------------------------------------------
// HUD (floating recording bar) + region overlay
// ---------------------------------------------------------------------------
function showHud(): void {
  if (hudWin && !hudWin.isDestroyed()) { hudWin.showInactive(); return; }
  const d = screen.getPrimaryDisplay().workArea;
  hudWin = new BrowserWindow({
    width: 340, height: 56, x: Math.round(d.x + d.width / 2 - 170), y: d.y + 16,
    frame: false, transparent: true, resizable: false, alwaysOnTop: true, skipTaskbar: true, focusable: true, show: false,
    webPreferences: { preload: path.join(preloadDir, 'index.js'), contextIsolation: true, sandbox: false },
  });
  hudWin.setAlwaysOnTop(true, 'screen-saver');
  // exclude the bar itself from screen capture (Windows 10 2004+ / macOS)
  hudWin.setContentProtection(true);
  hudWin.once('ready-to-show', () => hudWin?.showInactive());
  hudWin.on('closed', () => { hudWin = null; });
  load(hudWin, 'hud.html');
}
function hideHud(): void { if (hudWin && !hudWin.isDestroyed()) hudWin.close(); hudWin = null; }

function pickRegion(): Promise<{ x: number; y: number; w: number; h: number } | null> {
  return new Promise((resolve) => {
    const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const ov = new BrowserWindow({
      x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
      frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, resizable: false, movable: false, fullscreenable: false, hasShadow: false,
      webPreferences: { preload: path.join(preloadDir, 'index.js'), contextIsolation: true, sandbox: false },
    });
    ov.setAlwaysOnTop(true, 'screen-saver');
    let done = false;
    const finish = (r: { x: number; y: number; w: number; h: number } | null) => {
      if (done) return; done = true;
      ipcMain.removeListener('region:done', onDone);
      if (!ov.isDestroyed()) ov.close();
      resolve(r);
    };
    const onDone = (e: Electron.IpcMainEvent, r: { x: number; y: number; w: number; h: number } | null) => {
      if (e.sender !== ov.webContents) return;
      finish(r && r.w > 8 && r.h > 8 ? { x: d.bounds.x + r.x, y: d.bounds.y + r.y, w: r.w, h: r.h } : null);
    };
    ipcMain.on('region:done', onDone);
    ov.on('closed', () => finish(null));
    load(ov, 'overlay.html');
  });
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
function handle<T extends unknown[], R>(ch: string, fn: (e: Electron.IpcMainInvokeEvent, ...a: T) => R | Promise<R>): void {
  ipcMain.handle(ch, async (e, ...a) => {
    try { return await fn(e, ...(a as T)); } catch (err) {
      log.error(`ipc ${ch} failed`, (err as Error).message);
      throw err;
    }
  });
}

function presetsDir(): string { const d = path.join(app.getPath('userData'), 'presets'); fs.mkdirSync(d, { recursive: true }); return d; }
function userPresets(): Preset[] {
  const out: Preset[] = [];
  for (const f of fs.readdirSync(presetsDir())) {
    if (!f.endsWith('.json')) continue;
    try { out.push(parsePreset(JSON.parse(fs.readFileSync(path.join(presetsDir(), f), 'utf8')))); } catch (e) { log.warn('bad preset', { f, err: (e as Error).message }); }
  }
  return out;
}

// ---------------------------------------------------------------------------
// updates: automatic check at startup (+10 s) and every 6 h, only in packaged
// builds, never in e2e runs, and only while the setting is on. Never downloads by itself.
let updater: Updater | null = null;
const UPDATE_EVERY_MS = 6 * 3600_000;
function scheduleUpdateChecks(): void {
  const auto = () => app.isPackaged && process.env.SMOOVE_E2E !== '1' && getSettings().updates.autoCheck;
  const tick = () => { if (auto() && updater && !rec && !exportActive()) void updater.check(); };
  setTimeout(tick, 10_000);
  setInterval(tick, UPDATE_EVERY_MS).unref();
}

function registerIpc(): void {
  registerExportIpc();

  // renderer streams stamp their marks in main's clock (offset measured by ping)
  ipcMain.on('clock:now', (e) => { e.returnValue = nowEpoch(); });

  handle('app:info', async () => {
    const ff = await resolveFfmpeg(getSettings().ffmpegPath || undefined);
    return {
      branding: BRANDING, platform: process.platform, arch: process.arch, electron: process.versions.electron, chrome: process.versions.chrome,
      ffmpeg: ff, projectsRoot: projectsRoot(), logs: logDirectory(), hook: hookAvailable(), vision: visionAssets(),
      displays: physicalDisplays(), devBuild: isDevBuild(), verbose: isVerbose(),
    };
  });
  handle('app:openExternal', (_e, url: string) => { if (/^https:\/\//.test(url)) return shell.openExternal(url); });
  handle('app:showItem', (_e, p: string) => shell.showItemInFolder(p));
  handle('app:openPath', (_e, p: string) => shell.openPath(p));
  handle('app:openLogs', () => shell.openPath(logDirectory()));

  handle('settings:get', () => getSettings());
  handle('settings:update', (_e, patch: unknown) => {
    const s = updateSettings(patch);
    if (s.projectsRoot) { setProjectsRoot(s.projectsRoot); allowPath(s.projectsRoot); }
    const failed = registerHotkeys();
    return { settings: s, hotkeyFailures: failed };
  });

  // ---- video card
  // the portable .exe deletes its extracted files when it closes, so it cannot reopen itself safely
  handle('gpu:get', async () => ({ ...(await gpuStatus()), canRestart: !isPortable() }));
  handle('app:restart', () => {
    if (rec) throw new Error('Pare a gravação antes de reiniciar.');
    if (exportActive()) throw new Error('Espere a exportação terminar antes de reiniciar.');
    if (!isPortable()) app.relaunch();
    app.quit();
  });

  handle('diag:run', async (e) => {
    if (diagRunning) throw new Error('O diagnóstico já está rodando.');
    if (rec) throw new Error('Pare a gravação antes de rodar o diagnóstico.');
    if (exportActive()) throw new Error('Espere a exportação terminar antes de rodar o diagnóstico.');
    diagRunning = true;
    try {
      const file = await runDiagnostics(await ffmpegPath(), isDevBuild(), (done, total, label) => e.sender.send('diag:progress', { done, total, label }));
      allowPath(path.dirname(file));
      return { file };
    } finally { diagRunning = false; }
  });
  handle('diag:openFolder', (_e, file: string) => {
    const dir = path.join(app.getPath('userData'), 'diagnostics');
    if (file && path.dirname(path.resolve(file)) === dir && fs.existsSync(file)) shell.showItemInFolder(file); else { fs.mkdirSync(dir, { recursive: true }); return shell.openPath(dir); }
  });

  // ---- updates
  handle('update:get', () => updater?.state ?? null);
  handle('update:check', () => updater?.check() ?? null);
  handle('update:download', () => updater?.download() ?? null);
  handle('update:cancel', () => { updater?.cancel(); });
  handle('update:install', () => updater?.install() ?? null);
  handle('update:openPage', () => shell.openExternal(RELEASES_PAGE));

  handle('probe:get', async (e, force: boolean) => getProbe(!!force, (d, t) => e.sender.send('probe:progress', { done: d, total: t })));

  handle('sources:list', async () => {
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: true });
    const own = new Set(BrowserWindow.getAllWindows().map((w) => w.getMediaSourceId()));
    return sources.filter((s) => !own.has(s.id)).map((s) => ({
      id: s.id, name: s.name, displayId: s.display_id, kind: s.id.startsWith('screen:') ? 'display' : 'window',
      thumbnail: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL(), icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : '',
    }));
  });

  handle('region:pick', () => pickRegion());
  ipcMain.on('region:done', () => { /* handled per overlay */ });

  handle('media:access', async (_e, kinds: Array<'camera' | 'microphone'>) => {
    if (process.platform !== 'darwin') return true;
    let ok = true;
    for (const k of kinds) if (systemPreferences.getMediaAccessStatus(k) !== 'granted') ok = (await systemPreferences.askForMediaAccess(k)) && ok;
    return ok;
  });

  // ---- recording ----
  handle('rec:start', async (_e, o: { source: SourceSpec; fps: number; scale: number; backend: 'auto' | 'ddagrab' | 'gdigrab'; name: string; cursorOnly?: boolean }) => {
    if (rec) throw new Error('Já existe uma gravação em andamento.');
    const ff = await ffmpegPath();
    const probe = await getProbe();
    const encoders = probe.encoders.filter((x) => x.codec === 'h264' && x.works && x.id !== 'h264_mf')
      .sort((a, b) => (gpuActive() ? 0 : Number(a.hardware) - Number(b.hardware))).map((x) => x.id);
    const target = await resolveTarget(ff, o.source);
    const fps = clampFps(o.fps);
    const s = new RecordingSession({ ffmpeg: ff, target, fps, scale: o.scale, backend: o.backend, encoders, name: o.name, cursorOnly: !!o.cursorOnly });
    s.onFatal = (msg) => mainWin?.webContents.send('rec:fatal', msg);
    await s.start();
    rec = s;
    allowPath(s.dir);
    showHud();
    return { id: s.id, dir: s.dir, rect: target.rect, dda: !!target.dda };
  });
  handle('rec:pause', async () => { await rec?.pause(); hudWin?.webContents.send('hud:state', rec?.status); return rec?.status; });
  handle('rec:resume', async () => { await rec?.resume(); hudWin?.webContents.send('hud:state', rec?.status); return rec?.status; });
  handle('rec:status', () => rec?.status ?? null);
  ipcMain.on('rec:chunk', (_e, kind: MediaKind, data: ArrayBuffer) => { rec?.appendChunk(kind, Buffer.from(data)); });
  handle('rec:stop', async (_e, media: FinalizeMedia[]) => {
    const s = rec;
    if (!s) throw new Error('Nenhuma gravação ativa.');
    hideHud();
    try {
      const m: ProjectManifest = await s.stop(media);
      return { dir: s.dir, manifest: m };
    } finally { rec = null; }
  });
  handle('rec:cancel', () => { rec?.abort(); rec = null; hideHud(); });
  ipcMain.on('hud:action', (_e, action: string) => mainWin?.webContents.send('hotkey', action));
  handle('hud:status', () => rec?.status ?? null);

  // ---- projects ----
  handle('projects:list', () => listProjects().map((p) => { allowPath(p.dir); return { ...p, thumbnail: p.thumbnail ? `${mediaUrl(p.thumbnail)}?v=${Date.parse(p.updatedAt)}` : null }; }));
  handle('projects:load', (_e, dir: string) => {
    allowPath(dir);
    const p = loadProject(dir);
    const r = p.manifest.recording;
    const abs = (rel?: string) => (rel ? path.join(dir, rel) : undefined);
    const music = p.manifest.edit.audio.music.file;
    if (music) allowPath(music);
    return {
      project: p,
      urls: {
        screen: mediaUrl(abs(r.screen.file)!), webcam: r.webcam ? mediaUrl(abs(r.webcam.file)!) : null,
        mic: r.mic ? mediaUrl(abs(r.mic.file)!) : null, system: r.system ? mediaUrl(abs(r.system.file)!) : null,
        music: music && fs.existsSync(music) ? mediaUrl(music) : null,
      },
    };
  });
  handle('projects:saveEdit', (_e, dir: string, edit: EditState) => {
    const p = loadProject(dir);
    p.manifest.edit = edit;
    saveManifest(dir, p.manifest);
    return true;
  });
  const saveTrack = (dir: string, kind: 'face' | 'vad' | 'activity', data: unknown): string => {
    const rel = `tracks/${kind}.json`;
    writeJsonAtomic(path.join(dir, rel), data);
    const p = loadProject(dir);
    p.manifest.recording.tracks[kind] = rel;
    saveManifest(dir, p.manifest);
    return rel;
  };
  handle('projects:saveTrack', (_e, dir: string, kind: 'face' | 'vad', data: unknown) => saveTrack(dir, kind, data));
  handle('projects:setOffset', (_e, dir: string, kind: 'webcam' | 'mic' | 'system', offset: number) => {
    const p = loadProject(dir);
    const s = p.manifest.recording[kind];
    if (s) { s.offset = offset; saveManifest(dir, p.manifest); }
    return true;
  });
  handle('projects:rename', (_e, dir: string, name: string) => renameProject(dir, name));
  handle('projects:trash', (_e, dir: string) => trashProject(dir));
  handle('projects:recover', async (_e, dir: string) => { const m = await recoverSession(dir, await ffmpegPath()); return { dir, manifest: m }; });
  handle('projects:openFolder', () => shell.openPath(projectsRoot()));

  // ---- analysis: decode a stream to 16 kHz mono float PCM ----
  handle('analysis:pcm', async (_e, dir: string, rel: string) => {
    const ff = await ffmpegPath();
    const { spawn } = await import('node:child_process');
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const p = spawn(ff, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', path.join(dir, rel), '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'], { windowsHide: true });
      const chunks: Buffer[] = [];
      let err = '';
      p.stdout.on('data', (d: Buffer) => chunks.push(d));
      p.stderr.on('data', (d: Buffer) => { err += d.toString(); });
      p.on('close', (code) => {
        if (code !== 0) return reject(new Error('Falha ao decodificar o áudio: ' + err.slice(-300)));
        const b = Buffer.concat(chunks);
        resolve(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength - (b.byteLength % 4)) as ArrayBuffer);
      });
    });
  });

  handle('analysis:peaks', async (_e, dir: string, rel: string) => audioPeaks(await ffmpegPath(), path.join(dir, rel)));
  // one run per project: reopening the editor joins the analysis already going on
  const screenRuns = new Map<string, ReturnType<typeof screenActivity>>();
  handle('analysis:screen', (e, dir: string) => {
    const going = screenRuns.get(dir);
    if (going) return going;
    const run = (async () => {
      const sc = loadProject(dir).manifest.recording.screen;
      const ranges = await screenActivity(await ffmpegPath(), dir, sc.file, sc.duration, (f) => { if (!e.sender.isDestroyed()) e.sender.send('analysis:screenProgress', f); });
      saveTrack(dir, 'activity', ranges);
      return ranges;
    })().finally(() => screenRuns.delete(dir));
    screenRuns.set(dir, run);
    return run;
  });

  // ---- presets ----
  handle('presets:list', () => [...BUILTIN_PRESETS, ...userPresets()]);
  handle('presets:save', (_e, raw: unknown) => {
    const p = parsePreset(raw);
    if (p.id.startsWith('builtin-')) p.id = `user-${Date.now().toString(36)}`;
    writeJsonAtomic(path.join(presetsDir(), `${p.id.replace(/[^\w-]/g, '')}.json`), p);
    return p;
  });
  handle('presets:delete', (_e, id: string) => { fs.rmSync(path.join(presetsDir(), `${id.replace(/[^\w-]/g, '')}.json`), { force: true }); return true; });
  handle('presets:exportFile', async (e, preset: Preset) => {
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const r = await dialog.showSaveDialog(win, { defaultPath: `${preset.name.replace(/[^\w\- ]/g, '')}.smoove-preset.json`, filters: [{ name: 'Smoove preset', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, JSON.stringify({ ...preset, builtIn: undefined }, null, 2));
    return r.filePath;
  });
  handle('presets:importFile', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Smoove preset', extensions: ['json'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const p = parsePreset(JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')));
    p.id = `user-${Date.now().toString(36)}`;
    writeJsonAtomic(path.join(presetsDir(), `${p.id}.json`), p);
    return p;
  });

  // ---- files ----
  handle('files:pick', async (e, kind: 'audio' | 'image' | 'ffmpeg' | 'folder') => {
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const filters = kind === 'audio' ? [{ name: 'Áudio', extensions: ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'opus', 'aac'] }]
      : kind === 'image' ? [{ name: 'Imagem', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
      : kind === 'ffmpeg' ? [{ name: 'FFmpeg', extensions: process.platform === 'win32' ? ['exe'] : ['*'] }] : [];
    const r = await dialog.showOpenDialog(win, { properties: kind === 'folder' ? ['openDirectory', 'createDirectory'] : ['openFile'], filters });
    if (r.canceled || !r.filePaths[0]) return null;
    const p = r.filePaths[0];
    allowPath(p);
    if (kind === 'image') {
      const ext = path.extname(p).slice(1).toLowerCase().replace('jpg', 'jpeg');
      return { path: p, url: `data:image/${ext};base64,${fs.readFileSync(p).toString('base64')}` };
    }
    return { path: p, url: mediaUrl(p) };
  });

  // ---- export ----
  handle('export:chooseOutput', async (e, name: string, container: ExportSettings['container']) => {
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const ext = FILE_EXT[container];
    const dir = getSettings().exportFolder || app.getPath('videos');
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(dir, `${name.replace(/[<>:"/\\|?*]/g, '')}.${ext}`), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    return r.canceled ? null : r.filePath ?? null;
  });
  handle('export:start', async (e, req: { dir: string; edit: EditState; settings: ExportSettings; outPath: string; range?: { start: number; end: number } }) => {
    if (exportActive()) throw new Error('Já existe uma exportação em andamento.');
    const ff = await ffmpegPath();
    const probe = await getProbe();
    req.settings = { ...req.settings, fps: clampFps(req.settings.fps) };
    if (req.settings.transparent) {
      // cursor layer: fixed alpha format, at the recorded screen's own size so it lines up
      const fmt = transparentFormat(req.settings);
      const sc = loadProject(req.dir).manifest.recording.screen;
      req.settings = { ...req.settings, codec: fmt.codec, container: fmt.container, encoder: fmt.encoder, width: sc.width - (sc.width % 2), height: sc.height - (sc.height % 2) };
    }
    const codec = req.settings.container === 'gif' ? 'gif' : req.settings.codec;
    const pick = pickEncoder(probe, codec, codec === 'gif' ? 'gif' : req.settings.encoder, gpuActive());
    if (!pick || !encoderInfo(pick.id)) {
      const reasons = probe.encoders.filter((x) => x.codec === codec).map((x) => `${x.label}: ${x.reason ?? 'ok'}`).join('; ');
      throw new Error(`Nenhum encoder funcional para ${codec.toUpperCase()} nesta máquina. ${reasons}`);
    }
    const project = loadProject(req.dir);
    const r = project.manifest.recording;
    const abs = (rel?: string) => (rel ? path.join(req.dir, rel) : undefined);
    const music = req.edit.audio.music.enabled && req.edit.audio.music.file && fs.existsSync(req.edit.audio.music.file) ? req.edit.audio.music.file : undefined;
    const job: ExportJob = {
      jobId: `job-${Date.now().toString(36)}`,
      project, edit: req.edit, settings: req.settings, encoderId: pick.id, fallbackReason: pick.fallbackReason,
      ffmpeg: ff, outPath: req.outPath, tmpDir: exportTmpDir(), appName: `${BRANDING.productName} ${BRANDING.version}`,
      assets: visionAssets(), noGpu: !gpuActive(),
      media: { screen: abs(r.screen.file)!, webcam: abs(r.webcam?.file), mic: abs(r.mic?.file), system: abs(r.system?.file), music },
      range: req.range,
    };
    startExport(job, e.sender, preloadDir, rendererTarget);
    return { jobId: job.jobId, encoder: pick.id, fallbackReason: pick.fallbackReason };
  });
  handle('export:cancel', () => cancelExport());

  handle('ffmpeg:validate', async (_e, p: string) => {
    const r = await run(p, ['-hide_banner', '-version'], { timeoutMs: 8000 });
    return r.code === 0 ? (/ffmpeg version (\S+)/.exec(r.stdout)?.[1] ?? 'ok') : null;
  });
}

// ---------------------------------------------------------------------------
app.whenReady().then(() => {
  initLogger(path.join(app.getPath('userData'), 'logs'));
  setVerbose(isDevBuild() || process.env.SMOOVE_VERBOSE === '1');
  log.info(`${BRANDING.productName} ${BRANDING.version} starting`, { electron: process.versions.electron, platform: process.platform, devBuild: isDevBuild(), verbose: isVerbose() });
  const s = getSettings();
  if (s.projectsRoot) setProjectsRoot(s.projectsRoot);
  allowPath(projectsRoot());
  handleMediaProtocol();

  // Camera/mic: only the 'media' permission is granted, and only to our own pages.
  const ownPage = (url: string) => url.startsWith('file://') || (!!process.env.ELECTRON_RENDERER_URL && url.startsWith(process.env.ELECTRON_RENDERER_URL));
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(permission === 'media' && ownPage(wc.getURL())));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media');
  // System audio: loopback capture through getDisplayMedia (Windows). The video
  // track is discarded by the recorder; FFmpeg captures the screen.
  session.defaultSession.setDisplayMediaRequestHandler((_req, cb) => {
    desktopCapturer.getSources({ types: ['screen'] }).then((src) => cb({ video: src[0], audio: 'loopback' })).catch(() => cb({}));
  });

  // Local-first: the app itself never talks to the network. This also stops
  // libraries' own telemetry (MediaPipe tries to POST usage logs to Google).
  // Links the user clicks open in the system browser, outside this session.
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (d, cb) => {
    const local = /^(https?|wss?):\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//.test(d.url);
    if (!local) log.info('blocked network request', d.url.split('?')[0]);
    cb({ cancel: !local });
  });

  updater = new Updater(app.getPath('userData'), isDevBuild(), {
    window: () => mainWin,
    busy: () => (rec ? 'Pare a gravação antes de atualizar.' : exportActive() ? 'Espere a exportação terminar antes de atualizar.' : diagRunning ? 'Espere o diagnóstico terminar antes de atualizar.' : null),
  });
  updater.on('state', (st) => mainWin?.webContents.send('update:state', st));
  registerIpc();
  createMainWindow();
  scheduleUpdateChecks();
  registerHotkeys();
  // warm the encoder probe in the background (cached per FFmpeg + driver)
  getProbe().then((p) => mainWin?.webContents.send('probe:ready', p)).catch((e) => log.warn('initial probe failed', (e as Error).message));
  ffmpegPath().then(prewarmCapture).catch((e) => log.warn('capture prewarm failed', (e as Error).message));
  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed'] as const) screen.on(ev as 'display-added', () => invalidateCaptureCache());
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createMainWindow(); });
});

// Quitting mid-recording keeps the files: the session is offered for recovery on next launch.
app.on('will-quit', () => { globalShortcut.unregisterAll(); rec?.interrupt(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
process.on('uncaughtException', (e) => log.error('uncaughtException', e));
process.on('unhandledRejection', (e) => log.error('unhandledRejection', e as Error));
