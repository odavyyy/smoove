/**
 * smoove-media://local/<encoded absolute path> — serves local media to the
 * renderers with HTTP Range support (needed for <video> seeking). Only paths
 * under explicitly allowed roots (projects folder, files the user picked) are
 * served.
 */
import fs from 'node:fs';
import path from 'node:path';
import { protocol } from 'electron';
import { Readable } from 'node:stream';

export const MEDIA_SCHEME = 'smoove-media';
const allowed = new Set<string>();

export function allowPath(p: string): void { allowed.add(path.resolve(p).toLowerCase()); }

function isAllowed(p: string): boolean {
  const r = path.resolve(p).toLowerCase();
  for (const a of allowed) if (r === a || r.startsWith(a + path.sep)) return true;
  return false;
}

export function registerSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
  ]);
}

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.flac': 'audio/flac', '.opus': 'audio/ogg',
  '.json': 'application/json', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.tflite': 'application/octet-stream', '.task': 'application/octet-stream', '.wasm': 'application/wasm',
};

export function handleMediaProtocol(): void {
  protocol.handle(MEDIA_SCHEME, async (req) => {
    const url = new URL(req.url);
    const file = decodeURIComponent(url.pathname.replace(/^\//, ''));
    if (!isAllowed(file)) return new Response('forbidden', { status: 403 });
    let st: fs.Stats;
    try { st = fs.statSync(file); } catch { return new Response('not found', { status: 404 }); }
    const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    const headers: Record<string, string> = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' };
    const range = req.headers.get('range');
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m && m[1] ? Number(m[1]) : 0;
      let end = m && m[2] ? Number(m[2]) : st.size - 1;
      if (!m?.[1] && m?.[2]) { start = st.size - Number(m[2]); end = st.size - 1; }
      end = Math.min(end, st.size - 1);
      if (start > end || start >= st.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } });
      const body = Readable.toWeb(fs.createReadStream(file, { start, end })) as ReadableStream;
      return new Response(body, { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': String(end - start + 1) } });
    }
    const body = Readable.toWeb(fs.createReadStream(file)) as ReadableStream;
    return new Response(body, { status: 200, headers: { ...headers, 'Content-Length': String(st.size) } });
  });
}

export function mediaUrl(p: string): string {
  return `${MEDIA_SCHEME}://local/${encodeURIComponent(path.resolve(p))}`;
}
