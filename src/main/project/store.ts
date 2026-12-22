/** Projects on disk: create, list, load, save (atomic), rename, trash, thumbnails. */
import fs from 'node:fs';
import path from 'node:path';
import { app, shell } from 'electron';
import { BRANDING } from '@shared/branding';
import type { ProjectManifest, LoadedProject, CursorSample, ClickEvent, FaceSample, VadData } from '@shared/project';
import { normalizeManifest } from '@core/project/manifest';
import { run } from '../ffmpeg/run';
import { logger } from '../logger';

const log = logger('projects');

export interface ProjectSummary {
  id: string;
  dir: string;
  name: string;
  updatedAt: string;
  duration: number;
  width: number;
  height: number;
  thumbnail: string | null;
  hasWebcam: boolean;
  recovering?: boolean;
}

let rootOverride: string | null = null;
export function setProjectsRoot(p: string | null): void { rootOverride = p; }

export function projectsRoot(): string {
  const dir = rootOverride ?? path.join(app.getPath('documents'), BRANDING.projectsFolderName, 'Projects');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function writeJsonAtomic(file: string, data: unknown): void {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

const slug = (s: string) => s.normalize('NFKD').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 40) || 'projeto';

export function newProjectDir(name: string): { id: string; dir: string } {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const dir = path.join(projectsRoot(), `${slug(name)}-${id}`);
  fs.mkdirSync(path.join(dir, 'media'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tracks'), { recursive: true });
  return { id, dir };
}

function readJson<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as T; } catch { return fallback; }
}

export function saveManifest(dir: string, m: ProjectManifest): void {
  m.updatedAt = new Date().toISOString();
  writeJsonAtomic(path.join(dir, 'project.json'), m);
}

export function loadProject(dir: string): LoadedProject {
  const raw = readJson<unknown>(path.join(dir, 'project.json'), null);
  if (!raw) throw new Error('Projeto não encontrado ou project.json corrompido.');
  const manifest = normalizeManifest(raw);
  const tr = manifest.recording.tracks;
  return {
    dir,
    manifest,
    cursor: readJson<CursorSample[]>(path.join(dir, tr.cursor), []),
    clicks: readJson<ClickEvent[]>(path.join(dir, tr.clicks), []),
    face: tr.face ? readJson<FaceSample[]>(path.join(dir, tr.face), []) : [],
    vad: tr.vad ? readJson<VadData | null>(path.join(dir, tr.vad), null) : null,
    activity: tr.activity ? readJson<LoadedProject['activity']>(path.join(dir, tr.activity), null) : null,
  };
}

export function listProjects(): ProjectSummary[] {
  const root = projectsRoot();
  const out: ProjectSummary[] = [];
  for (const name of fs.readdirSync(root)) {
    const dir = path.join(root, name);
    try {
      if (!fs.statSync(dir).isDirectory()) continue;
      if (fs.existsSync(path.join(dir, '.recording'))) {
        out.push({ id: name, dir, name: name.replace(/-[a-z0-9]+$/, ''), updatedAt: fs.statSync(dir).mtime.toISOString(), duration: 0, width: 0, height: 0, thumbnail: null, hasWebcam: false, recovering: true });
        continue;
      }
      const m = readJson<ProjectManifest | null>(path.join(dir, 'project.json'), null);
      if (!m?.recording?.screen) continue;
      const thumb = path.join(dir, 'thumb.jpg');
      out.push({
        id: m.id, dir, name: m.name, updatedAt: m.updatedAt,
        duration: m.recording.screen.duration, width: m.recording.screen.width, height: m.recording.screen.height,
        thumbnail: fs.existsSync(thumb) ? thumb : null, hasWebcam: !!m.recording.webcam,
      });
    } catch (e) { log.warn('skip project', { name, err: (e as Error).message }); }
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function makeThumbnail(ffmpeg: string, dir: string, videoRel: string, at = 1): Promise<void> {
  await run(ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-ss', String(at), '-i', path.join(dir, videoRel), '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', '-y', path.join(dir, 'thumb.jpg')], { timeoutMs: 30000 });
}

export function renameProject(dir: string, name: string): void {
  const p = loadProject(dir);
  p.manifest.name = name.trim().slice(0, 100) || p.manifest.name;
  saveManifest(dir, p.manifest);
}

/** Move to the OS trash (recoverable), never a hard delete. */
export async function trashProject(dir: string): Promise<void> {
  if (!path.resolve(dir).startsWith(path.resolve(projectsRoot()))) throw new Error('Caminho fora da pasta de projetos.');
  await shell.trashItem(dir);
}
