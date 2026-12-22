/** Local analysis that needs FFmpeg to decode: audio peaks for the timeline and changes on the recorded screen. */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { ScreenActivity, type Range } from '@core/time/autocut';

/** Runs FFmpeg and hands its stdout over in blocks of exactly `block` bytes (the last one may be shorter). */
function decodeBlocks(ff: string, args: string[], block: number, onBlock: (b: Buffer) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(ff, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...args, 'pipe:1'], { windowsHide: true });
    let rest: Buffer[] = [];
    let have = 0;
    let err = '';
    p.stdout.on('data', (d: Buffer) => {
      rest.push(d);
      have += d.length;
      if (have < block) return;
      const all = Buffer.concat(rest);
      let at = 0;
      for (; at + block <= all.length; at += block) onBlock(all.subarray(at, at + block));
      rest = [all.subarray(at)];
      have = all.length - at;
    });
    p.stderr.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-2000); });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code !== 0) { reject(new Error(`Falha ao analisar a gravação: ${err.trim().slice(-300)}`)); return; }
      if (have) onBlock(Buffer.concat(rest));
      resolve();
    });
  });
}

export const PEAK_RATE = 100;

/** Loudest sample (0..255) of every 10 ms. */
export async function audioPeaks(ff: string, file: string): Promise<Uint8Array> {
  const SR = 8000;
  const peaks: number[] = [];
  await decodeBlocks(ff, ['-i', file, '-vn', '-ac', '1', '-ar', String(SR), '-f', 's16le'], (SR / PEAK_RATE) * 2, (b) => {
    let m = 0;
    for (let i = 0; i + 1 < b.length; i += 2) { const v = Math.abs(b.readInt16LE(i)); if (v > m) m = v; }
    peaks.push(Math.min(255, Math.round(m / 128)));
  });
  return Uint8Array.from(peaks);
}

/** When the picture of the recorded screen changed (the cursor is not in the video, a blinking caret does not count). */
export async function screenActivity(ff: string, dir: string, rel: string, duration: number, onProgress: (f: number) => void): Promise<Range[]> {
  const W = 320; const H = 180; const RATE = 4;
  const det = new ScreenActivity(RATE);
  let n = 0;
  await decodeBlocks(ff, ['-i', path.join(dir, rel), '-an', '-vf', `fps=${RATE},scale=${W}:${H}:flags=area,format=gray`, '-f', 'rawvideo'], W * H, (b) => {
    if (b.length < W * H) return;
    det.push(new Uint8Array(b));
    if (++n % 20 === 0) onProgress(Math.min(1, n / Math.max(1, duration * RATE)));
  });
  return det.ranges();
}
