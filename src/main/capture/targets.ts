/*
 * Resolve what to capture (display / window / region) into a physical-pixel
 * rectangle plus, when possible, a Desktop Duplication output.
 *
 * The window-rect lookup (DWMWA_EXTENDED_FRAME_BOUNDS via PowerShell) is
 * derived from Mouse Studio (c) 2026 moego0, MIT — main.js getWindowRect.
 */
import { spawn } from 'node:child_process';
import { screen, type Display } from 'electron';
import { run } from '../ffmpeg/run';
import type { CaptureTarget } from './screen';
import { logger } from '../logger';

const log = logger('targets');

export type SourceSpec =
  | { kind: 'display'; displayId: string; label: string }
  | { kind: 'window'; sourceId: string; label: string }
  | { kind: 'region'; rect: { x: number; y: number; w: number; h: number }; label: string }; // rect in DIP

export interface PhysDisplay { id: string; rect: { x: number; y: number; w: number; h: number }; primary: boolean; scaleFactor: number; label: string; /** Hz (0 when unknown). */ refreshRate: number }

export function physicalDisplays(): PhysDisplay[] {
  const primary = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d: Display) => {
    const r = process.platform === 'win32' ? screen.dipToScreenRect(null, d.bounds) : {
      x: Math.round(d.bounds.x * d.scaleFactor), y: Math.round(d.bounds.y * d.scaleFactor),
      width: Math.round(d.bounds.width * d.scaleFactor), height: Math.round(d.bounds.height * d.scaleFactor),
    };
    return { id: String(d.id), rect: { x: r.x, y: r.y, w: r.width, h: r.height }, primary: d.id === primary, scaleFactor: d.scaleFactor, label: d.label || `Monitor ${d.id}`, refreshRate: Math.round(d.displayFrequency || 0) };
  });
}

let ddaOutputs: Array<{ idx: number; w: number; h: number }> | null = null;

/** Ask ddagrab which outputs exist and their sizes (cached). */
async function listDdaOutputs(ffmpeg: string, count: number): Promise<Array<{ idx: number; w: number; h: number }>> {
  if (ddaOutputs) return ddaOutputs;
  const out: Array<{ idx: number; w: number; h: number }> = [];
  for (let idx = 0; idx < Math.max(1, count) + 1; idx++) {
    const r = await run(ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'verbose', '-f', 'lavfi', '-i', `ddagrab=output_idx=${idx}:draw_mouse=0`, '-frames:v', '1', '-f', 'null', '-'], { timeoutMs: 10000 });
    const m = /Opened dxgi output \d+ with dimensions (\d+)x(\d+)/.exec(r.stderr);
    if (!m) break;
    out.push({ idx, w: Number(m[1]), h: Number(m[2]) });
  }
  ddaOutputs = out;
  log.info('ddagrab outputs', out);
  return out;
}

/** Map displays to ddagrab outputs by size; primary display claims the first match. */
async function ddaIndexFor(ffmpeg: string, d: PhysDisplay, all: PhysDisplay[]): Promise<number | null> {
  const outs = await listDdaOutputs(ffmpeg, all.length);
  const ordered = [...all].sort((a, b) => Number(b.primary) - Number(a.primary) || a.rect.x - b.rect.x || a.rect.y - b.rect.y);
  const used = new Set<number>();
  for (const disp of ordered) {
    const o = outs.find((x) => !used.has(x.idx) && x.w === disp.rect.w && x.h === disp.rect.h);
    if (!o) continue;
    used.add(o.idx);
    if (disp.id === d.id) return o.idx;
  }
  return null;
}

export function windowRect(sourceId: string): Promise<{ x: number; y: number; w: number; h: number } | null> {
  return new Promise((resolve) => {
    const m = /^window:(\d+):/.exec(sourceId);
    if (!m || process.platform !== 'win32') return resolve(null);
    const script = `
$sig = @'
using System;
using System.Runtime.InteropServices;
public class SmooveWinRect {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int s);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
}
'@
Add-Type -TypeDefinition $sig
$h = [IntPtr]${m[1]}
if ([SmooveWinRect]::IsIconic($h)) { Write-Output "MIN"; exit }
$r = New-Object SmooveWinRect+RECT
$ok = [SmooveWinRect]::DwmGetWindowAttribute($h, 9, [ref]$r, [System.Runtime.InteropServices.Marshal]::SizeOf($r))
if ($ok -ne 0) { [SmooveWinRect]::GetWindowRect($h, [ref]$r) | Out-Null }
Write-Output ("{0} {1} {2} {3}" -f $r.L, $r.T, $r.R, $r.B)`;
    const proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true });
    let out = '';
    proc.stdout.on('data', (d) => { out += d.toString(); });
    proc.on('error', () => resolve(null));
    proc.on('close', () => {
      if (out.trim() === 'MIN') return resolve(null);
      const p = out.trim().split(/\s+/).map(Number);
      if (p.length !== 4 || p.some((n) => !Number.isFinite(n))) return resolve(null);
      const [l, t, r, b] = p;
      resolve(r - l > 0 && b - t > 0 ? { x: l, y: t, w: r - l, h: b - t } : null);
    });
  });
}

/** Clip a rect to the virtual desktop (gdigrab fails on off-screen areas). */
function clipToDesktop(r: { x: number; y: number; w: number; h: number }, ds: PhysDisplay[]) {
  const minX = Math.min(...ds.map((d) => d.rect.x));
  const minY = Math.min(...ds.map((d) => d.rect.y));
  const maxX = Math.max(...ds.map((d) => d.rect.x + d.rect.w));
  const maxY = Math.max(...ds.map((d) => d.rect.y + d.rect.h));
  const x = Math.max(minX, r.x);
  const y = Math.max(minY, r.y);
  return { x, y, w: Math.min(maxX, r.x + r.w) - x, h: Math.min(maxY, r.y + r.h) - y };
}

export async function resolveTarget(ffmpeg: string, src: SourceSpec): Promise<CaptureTarget> {
  const displays = physicalDisplays();
  let rect: { x: number; y: number; w: number; h: number };
  if (src.kind === 'display') {
    const d = displays.find((x) => x.id === src.displayId) ?? displays.find((x) => x.primary) ?? displays[0];
    rect = { ...d.rect };
  } else if (src.kind === 'window') {
    const r = await windowRect(src.sourceId);
    if (!r) throw new Error('Não foi possível obter a posição da janela (ela está minimizada ou fechou?).');
    rect = clipToDesktop(r, displays);
  } else {
    const p = screen.dipToScreenRect(null, { x: src.rect.x, y: src.rect.y, width: src.rect.w, height: src.rect.h });
    rect = clipToDesktop({ x: p.x, y: p.y, w: p.width, h: p.height }, displays);
  }
  if (rect.w < 16 || rect.h < 16) throw new Error('A área escolhida é pequena demais.');

  // ddagrab only when the rect fits entirely inside one output
  const host = displays.find((d) => rect.x >= d.rect.x && rect.y >= d.rect.y && rect.x + rect.w <= d.rect.x + d.rect.w && rect.y + rect.h <= d.rect.y + d.rect.h);
  let dda: CaptureTarget['dda'];
  if (host && process.platform === 'win32') {
    const idx = await ddaIndexFor(ffmpeg, host, displays);
    if (idx !== null) {
      const full = rect.x === host.rect.x && rect.y === host.rect.y && rect.w === host.rect.w && rect.h === host.rect.h;
      dda = { outputIdx: idx, offsetX: rect.x - host.rect.x, offsetY: rect.y - host.rect.y, fullOutput: full };
    }
  }
  return { rect, dda, label: src.label };
}

/** Enumerate DXGI outputs ahead of the first recording (it spawns FFmpeg once per output). */
export async function prewarmCapture(ffmpeg: string): Promise<void> {
  if (process.platform !== 'win32') return;
  await listDdaOutputs(ffmpeg, screen.getAllDisplays().length);
}
/** Display topology changed: DXGI output indices may have moved. */
export function invalidateCaptureCache(): void { ddaOutputs = null; }
