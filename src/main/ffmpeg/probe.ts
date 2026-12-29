/**
 * Real encoder detection. For every encoder in the catalog that applies to this
 * platform we:
 *   1. check it is compiled into this FFmpeg (`-encoders`)
 *   2. actually initialise it and encode 15 frames of a test pattern
 *   3. for encoders with a 10-bit path, repeat with the 10-bit pixel format
 * The result (pass/fail + the reason FFmpeg gave) is cached per
 * FFmpeg build + GPU driver set, and re-run on demand from Settings.
 */
import fs from 'node:fs';
import { ENCODERS, videoEncoderArgs, type EncoderInfo, type Codec } from '@core/export/encoders';
import { run, ffmpegErrorSummary } from './run';
import { logger } from '../logger';

const log = logger('probe');

export interface EncoderStatus {
  id: string;
  codec: Codec;
  label: string;
  vendor: EncoderInfo['vendor'];
  hardware: boolean;
  compiled: boolean;
  works: boolean;
  tenBit: boolean;
  ms: number;
  reason?: string;
  note?: string;
}

export interface ProbeReport {
  key: string;
  ffmpeg: string;
  createdAt: string;
  encoders: EncoderStatus[];
  capture: { ddagrab: boolean; ddagrabReason?: string; gdigrab: boolean };
}

export async function compiledEncoders(ffmpeg: string): Promise<Set<string>> {
  const r = await run(ffmpeg, ['-hide_banner', '-encoders'], { timeoutMs: 10000 });
  const set = new Set<string>();
  for (const line of r.stdout.split(/\r?\n/)) {
    const m = /^\s*[VAS][\w.]{5}\s+(\S+)/.exec(line);
    if (m) set.add(m[1]);
  }
  return set;
}

export function friendlyReason(enc: EncoderInfo, stderr: string, timedOut: boolean): string {
  if (timedOut) return 'O encoder não respondeu em 20 s (driver travado ou dispositivo ocupado).';
  const s = stderr.toLowerCase();
  if (/no capable devices found|cannot load nvcuda|cuinit|nvenc.*not available|driver does not support/.test(s))
    return 'Nenhuma GPU NVIDIA compatível ou driver sem suporte a NVENC.';
  if (/amf.*(failed|not available|init)|dll.*amf|amfrt64/.test(s)) return 'Runtime AMD AMF indisponível (sem GPU AMD ou driver).';
  if (/mfx|qsv|unsupported.*session|error initializing an mfx session|device creation failed/.test(s))
    return 'Intel Quick Sync indisponível (sem GPU Intel ativa ou driver/oneVPL ausente).';
  if (/videotoolbox/.test(s)) return 'VideoToolbox recusou a sessão.';
  if (/could not find|no such/.test(s) && /mft/.test(s)) return 'Nenhum encoder Media Foundation para este codec.';
  if (/codec not currently supported|not supported by hardware|unsupported codec/.test(s))
    return 'A GPU presente não suporta este codec por hardware.';
  return ffmpegErrorSummary(stderr) || `Falhou ao inicializar ${enc.id}.`;
}

export interface EncodeTest { ok: boolean; ms: number; reason?: string; args: string[]; code: number | null; stderr: string; frames: number }

/** One real encode of a test pattern; `frames`/`size` are larger in the diagnostic to measure fps. */
export async function testEncode(ffmpeg: string, enc: EncoderInfo, tenBit: boolean, frames = 15, size = '640x360'): Promise<EncodeTest> {
  const t0 = Date.now();
  const vargs = videoEncoderArgs(enc, { rateControl: 'quality', quality: 70, bitrateKbps: 4000, speed: 'fast', tenBit, gop: 30 }, 30);
  const input = enc.codec === 'gif'
    ? ['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=10', '-frames:v', String(Math.min(frames, 30)), '-c:v', 'gif', '-f', 'null', '-']
    : ['-f', 'lavfi', '-i', `testsrc2=s=${size}:r=30`, '-frames:v', String(frames), ...vargs, '-f', 'null', '-'];
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', ...input];
  const r = await run(ffmpeg, args, { timeoutMs: 20000 + frames * 100 });
  const ok = r.code === 0 && !r.timedOut;
  return { ok, ms: Date.now() - t0, reason: ok ? undefined : friendlyReason(enc, r.stderr, r.timedOut), args, code: r.code, stderr: r.stderr, frames: enc.codec === 'gif' ? Math.min(frames, 30) : frames };
}

async function testDdagrab(ffmpeg: string): Promise<{ ok: boolean; reason?: string }> {
  if (process.platform !== 'win32') return { ok: false, reason: 'Somente Windows.' };
  const r = await run(ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'ddagrab=output_idx=0:draw_mouse=0', '-frames:v', '1', '-f', 'null', '-'], { timeoutMs: 15000 });
  return r.code === 0 ? { ok: true } : { ok: false, reason: ffmpegErrorSummary(r.stderr) };
}

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(new Array(Math.min(n, items.length)).fill(0).map(async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

export async function probeEncoders(ffmpeg: string, key: string, onProgress?: (done: number, total: number) => void): Promise<ProbeReport> {
  const compiled = await compiledEncoders(ffmpeg);
  const list = ENCODERS.filter((e) => e.platforms.includes(process.platform as 'win32'));
  let done = 0;
  // Hardware sessions are limited (e.g. NVENC consumer cards): run 2 at a time.
  const encoders = await pool(list, 2, async (enc): Promise<EncoderStatus> => {
    const base = { id: enc.id, codec: enc.codec, label: enc.label, vendor: enc.vendor, hardware: enc.hardware, note: enc.note };
    let st: EncoderStatus;
    if (!compiled.has(enc.id)) {
      st = { ...base, compiled: false, works: false, tenBit: false, ms: 0, reason: 'Não incluído neste build do FFmpeg.' };
    } else {
      const r8 = await testEncode(ffmpeg, enc, false);
      let tenBit = false;
      if (r8.ok && enc.pix10 && enc.pix10 !== enc.pix8) tenBit = (await testEncode(ffmpeg, enc, true)).ok;
      st = { ...base, compiled: true, works: r8.ok, tenBit, ms: r8.ms, reason: r8.reason };
    }
    done++;
    onProgress?.(done, list.length);
    return st;
  });
  const dda = await testDdagrab(ffmpeg);
  const report: ProbeReport = {
    key, ffmpeg, createdAt: new Date().toISOString(), encoders,
    capture: { ddagrab: dda.ok, ddagrabReason: dda.reason, gdigrab: process.platform === 'win32' && compiled.size > 0 },
  };
  log.info('probe finished', encoders.map((e) => `${e.id}:${e.works ? 'ok' : 'no'}`).join(' '));
  return report;
}

export function loadCachedProbe(file: string, key: string): ProbeReport | null {
  try {
    const r = JSON.parse(fs.readFileSync(file, 'utf8')) as ProbeReport;
    return r.key === key ? r : null;
  } catch { return null; }
}

/** Choose the encoder for a codec: the explicit choice if it works, else the best working one (on the CPU first when the video card is turned off). */
export function pickEncoder(report: ProbeReport, codec: Codec, requested: string, useGpu = true): { id: string; fallbackReason?: string } | null {
  const working = report.encoders.filter((e) => e.codec === codec && e.works);
  if (!useGpu) working.sort((a, b) => Number(a.hardware) - Number(b.hardware));
  if (requested !== 'auto') {
    const want = report.encoders.find((e) => e.id === requested);
    if (want?.works) return { id: want.id };
    const alt = working[0];
    if (!alt) return null;
    return { id: alt.id, fallbackReason: `${requested} indisponível (${want?.reason ?? 'desconhecido'}); usando ${alt.label}.` };
  }
  return working[0] ? { id: working[0].id } : null;
}
