import { spawn, type ChildProcess } from 'node:child_process';
import { isVerbose, logger } from '../logger';

const log = logger('ffmpeg');

export interface RunResult { code: number | null; stdout: string; stderr: string; timedOut: boolean }

/** Run a binary, capture output (stderr tail kept), with an optional timeout. */
export function run(bin: string, args: string[], opts: { timeoutMs?: number; input?: Buffer } = {}): Promise<RunResult> {
  return new Promise((resolve) => {
    let proc: ChildProcess;
    try {
      proc = spawn(bin, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ code: -1, stdout: '', stderr: String((e as Error).message), timedOut: false });
      return;
    }
    const t0 = Date.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    proc.stdout?.on('data', (d) => { stdout += d.toString(); if (stdout.length > 2e6) stdout = stdout.slice(-1e6); });
    proc.stderr?.on('data', (d) => { stderr += d.toString(); if (stderr.length > 2e5) stderr = stderr.slice(-1e5); });
    const timer = opts.timeoutMs ? setTimeout(() => { timedOut = true; proc.kill('SIGKILL'); }, opts.timeoutMs) : null;
    proc.on('error', (e) => { stderr += e.message; });
    proc.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (isVerbose()) log.debug('run', { bin, args, code, timedOut, ms: Date.now() - t0, stderr: stderr.slice(-4000) });
      resolve({ code, stdout, stderr, timedOut });
    });
    if (opts.input) proc.stdin?.end(opts.input); else proc.stdin?.end();
  });
}

/** Last meaningful error lines from FFmpeg stderr (for user-facing messages). */
export function ffmpegErrorSummary(stderr: string): string {
  const lines = stderr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const useful = lines.filter((l) => /error|fail|cannot|not supported|unsupported|invalid|no capable|no device|out of memory|driver/i.test(l));
  return (useful.length ? useful.slice(-3) : lines.slice(-2)).join(' | ').slice(0, 400);
}
