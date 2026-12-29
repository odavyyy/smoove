/** "Usar a placa de vídeo": the switch, what the computer has, and what is in use in this run. */
import { app } from 'electron';
import { getSettings } from './settings';
import { run } from './ffmpeg/run';
import { logger } from './logger';

const log = logger('gpu');
let active = true;

export interface GpuStatus {
  /** Name of the video card; empty when none was recognised. */
  name: string;
  compatible: boolean;
  /** The setting. */
  enabled: boolean;
  /** What this run is using: the setting only takes effect at the next start. */
  active: boolean;
}

/** Must run before the app is ready. */
export function applyGpuSetting(): void {
  active = getSettings().gpu.enabled;
  // WebGL on the CPU when there is no usable card: the 3D camera is slow there, but works
  app.commandLine.appendSwitch('enable-unsafe-swiftshader');
  if (!active) { app.disableHardwareAcceleration(); return; }
  // let Chromium use the GPU for canvas/video even on blocklisted drivers
  app.commandLine.appendSwitch('ignore-gpu-blocklist');
  app.commandLine.appendSwitch('enable-gpu-rasterization');
  app.commandLine.appendSwitch('enable-zero-copy');
}

export function gpuActive(): boolean { return active; }

// Microsoft Basic Display/Render and SwiftShader are not video cards
const NOT_A_CARD = new Set([0, 0x1414, 0xffff]);

async function cardName(): Promise<string> {
  if (process.platform !== 'win32') return '';
  const ps = "@(Get-CimInstance Win32_VideoController | Where-Object { $_.PNPDeviceID -like 'PCI*' -and $_.PNPDeviceID -notlike '*VEN_1414*' } | ForEach-Object Name) -join '|'";
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeoutMs: 15000 });
  return r.code === 0 ? r.stdout.trim().split('|').filter(Boolean).join(' e ') : '';
}

let known: Promise<{ name: string; compatible: boolean }> | null = null;
export async function gpuStatus(): Promise<GpuStatus> {
  known ??= (async () => {
    const name = await cardName().catch(() => '');
    let compatible = !!name;
    if (active) {
      // the card may exist and still not be usable (driver problem): then Chromium draws on the CPU
      const accelerated = /^enabled/.test(app.getGPUFeatureStatus().webgl ?? '');
      const devices = ((await app.getGPUInfo('basic').catch(() => ({}))) as { gpuDevice?: Array<{ vendorId: number }> }).gpuDevice ?? [];
      compatible = accelerated && (!!name || devices.some((d) => !NOT_A_CARD.has(d.vendorId)));
    }
    log.info('gpu', { name, compatible, active, features: app.getGPUFeatureStatus() });
    return { name, compatible };
  })();
  return { ...(await known), enabled: getSettings().gpu.enabled, active };
}
