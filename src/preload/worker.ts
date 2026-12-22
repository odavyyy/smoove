/**
 * Preload for the hidden export window. contextIsolation is OFF for this
 * window only (it loads nothing but our own bundled worker page, no remote
 * content), so frame buffers go to FFmpeg's stdin without an IPC copy.
 */
import { ipcRenderer } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';

export interface EncoderHandle {
  write(data: Uint8Array): Promise<void>;
  end(): Promise<{ code: number | null; stderr: string }>;
  kill(): void;
  onProgress(cb: (p: Record<string, string>) => void): void;
}

const handles = new Map<string, fsp.FileHandle>();

const api = {
  /** SMOOVE_NO_GPU_READBACK=1 exports through RGBA + CPU conversion (to compare, or if a driver misbehaves). */
  noGpuReadback: process.env.SMOOVE_NO_GPU_READBACK === '1',
  onJob(cb: (job: unknown) => void) { ipcRenderer.on('worker:job', (_e, job) => cb(job)); },
  onCancel(cb: () => void) { ipcRenderer.on('worker:cancel', () => cb()); },
  send(channel: 'progress' | 'done' | 'error' | 'log', payload: unknown) { ipcRenderer.send(`worker:${channel}`, payload); },
  fileSize(p: string): number { return fs.statSync(p).size; },
  exists(p: string): boolean { return fs.existsSync(p); },
  async readRange(p: string, offset: number, length: number): Promise<Uint8Array> {
    let h = handles.get(p);
    if (!h) { h = await fsp.open(p, 'r'); handles.set(p, h); }
    const buf = Buffer.allocUnsafe(length);
    const { bytesRead } = await h.read(buf, 0, length, offset);
    return new Uint8Array(buf.buffer, buf.byteOffset, bytesRead);
  },
  async closeFiles() { for (const h of handles.values()) await h.close().catch(() => {}); handles.clear(); },
  writeFile(p: string, data: ArrayBuffer) { fs.writeFileSync(p, Buffer.from(data)); },
  removeFile(p: string) { try { fs.rmSync(p, { force: true }); } catch { /* ignore */ } },
  spawnEncoder(bin: string, args: string[]): EncoderHandle {
    const proc = spawn(bin, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    let progressCb: ((p: Record<string, string>) => void) | null = null;
    let acc: Record<string, string> = {};
    let lineBuf = '';
    proc.stdout.on('data', (d: Buffer) => {
      lineBuf += d.toString();
      let i;
      while ((i = lineBuf.indexOf('\n')) >= 0) {
        const line = lineBuf.slice(0, i).trim(); lineBuf = lineBuf.slice(i + 1);
        const eq = line.indexOf('=');
        if (eq > 0) acc[line.slice(0, eq)] = line.slice(eq + 1);
        if (line.startsWith('progress=')) { progressCb?.(acc); acc = {}; }
      }
    });
    proc.stderr.on('data', (d: Buffer) => { stderr += d.toString(); if (stderr.length > 40000) stderr = stderr.slice(-20000); });
    const closed = new Promise<{ code: number | null; stderr: string }>((res) => proc.on('close', (code) => res({ code, stderr })));
    let dead = false;
    proc.on('error', (e) => { stderr += e.message; dead = true; });
    proc.on('close', () => { dead = true; });
    proc.stdin.on('error', () => { dead = true; });
    return {
      write(data: Uint8Array) {
        if (dead) return Promise.reject(new Error('O FFmpeg encerrou: ' + stderr.slice(-300)));
        const ok = proc.stdin.write(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
        if (ok) return Promise.resolve();
        return new Promise<void>((res, rej) => {
          const onDrain = () => { proc.off('close', onClose); res(); };
          const onClose = () => { proc.stdin.off('drain', onDrain); rej(new Error('O FFmpeg encerrou: ' + stderr.slice(-300))); };
          proc.stdin.once('drain', onDrain);
          proc.once('close', onClose);
        });
      },
      end() { try { proc.stdin.end(); } catch { /* ignore */ } return closed; },
      kill() { try { proc.kill('SIGKILL'); } catch { /* ignore */ } },
      onProgress(cb) { progressCb = cb; },
    };
  },
};

export type WorkerApi = typeof api;
(globalThis as unknown as { smooveWorker: WorkerApi }).smooveWorker = api;
