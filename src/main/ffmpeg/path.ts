/**
 * Locate FFmpeg: user override → bundled ffmpeg-static → PATH.
 * In a packaged app the bundled binary lives in app.asar.unpacked (same
 * rewrite the reference project used — Mouse Studio (c) moego0, MIT).
 */
import fs from 'node:fs';
import path from 'node:path';
import { run } from './run';

export interface FfmpegInfo { path: string; version: string; source: 'custom' | 'bundled' | 'system' }

function bundledPath(): string | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    let p: string | null = require('ffmpeg-static');
    if (p && p.includes('app.asar') && !p.includes('app.asar.unpacked')) p = p.replace('app.asar', 'app.asar.unpacked');
    return p && fs.existsSync(p) ? p : null;
  } catch { return null; }
}

function systemCandidates(): string[] {
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  return (process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map((d) => path.join(d, exe));
}

async function versionOf(p: string): Promise<string | null> {
  const r = await run(p, ['-hide_banner', '-version'], { timeoutMs: 8000 });
  if (r.code !== 0) return null;
  const m = /ffmpeg version (\S+)/.exec(r.stdout);
  return m ? m[1] : 'unknown';
}

let cached: FfmpegInfo | null = null;

export async function resolveFfmpeg(customPath?: string, force = false): Promise<FfmpegInfo | null> {
  if (cached && !force) return cached;
  const tries: Array<[string, FfmpegInfo['source']]> = [];
  if (customPath) tries.push([customPath, 'custom']);
  const b = bundledPath();
  if (b) tries.push([b, 'bundled']);
  for (const c of systemCandidates()) if (fs.existsSync(c)) tries.push([c, 'system']);
  for (const [p, source] of tries) {
    const v = await versionOf(p);
    if (v) { cached = { path: p, version: v, source }; return cached; }
  }
  cached = null;
  return null;
}

export function currentFfmpeg(): FfmpegInfo | null { return cached; }
