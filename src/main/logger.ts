/**
 * Small file logger: one file per day under <userData>/logs, keeps the last
 * 14 files. Every line is "ISO-time LEVEL [scope] message {json}".
 */
import fs from 'node:fs';
import path from 'node:path';

type Level = 'debug' | 'info' | 'warn' | 'error';
let dir = '';
let stream: fs.WriteStream | null = null;
let day = '';
let verbose = false;

/** Verbose mode (test builds, or SMOOVE_VERBOSE=1): every FFmpeg command and its full stderr are logged. */
export function setVerbose(v: boolean): void { verbose = v; }
export function isVerbose(): boolean { return verbose; }
export function currentLogFile(): string | null { return dir ? path.join(dir, `smoove-${new Date().toISOString().slice(0, 10)}.log`) : null; }

export function initLogger(logDir: string): void {
  dir = logDir;
  fs.mkdirSync(dir, { recursive: true });
  try {
    const files = fs.readdirSync(dir).filter((f) => f.startsWith('smoove-') && f.endsWith('.log')).sort();
    for (const f of files.slice(0, Math.max(0, files.length - 14))) fs.unlinkSync(path.join(dir, f));
  } catch { /* ignore */ }
}

function ensureStream(): fs.WriteStream | null {
  if (!dir) return null;
  const d = new Date().toISOString().slice(0, 10);
  if (d !== day || !stream) {
    stream?.end();
    day = d;
    stream = fs.createWriteStream(path.join(dir, `smoove-${d}.log`), { flags: 'a' });
  }
  return stream;
}

function write(level: Level, scope: string, msg: string, data?: unknown): void {
  let extra = '';
  if (data !== undefined) {
    try { extra = ' ' + JSON.stringify(data instanceof Error ? { message: data.message, stack: data.stack } : data); } catch { extra = ' [unserializable]'; }
  }
  const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} [${scope}] ${msg}${extra}`;
  if (level === 'error') console.error(line); else if (level === 'warn') console.warn(line); else console.log(line);
  ensureStream()?.write(line + '\n');
}

export function logger(scope: string) {
  return {
    debug: (m: string, d?: unknown) => write('debug', scope, m, d),
    info: (m: string, d?: unknown) => write('info', scope, m, d),
    warn: (m: string, d?: unknown) => write('warn', scope, m, d),
    error: (m: string, d?: unknown) => write('error', scope, m, d),
  };
}

export function logDirectory(): string { return dir; }
