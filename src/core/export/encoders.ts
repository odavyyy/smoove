/**
 * Encoder catalog and FFmpeg argument builder. Pure data + functions; the
 * main process probes which encoders actually work (src/main/ffmpeg/probe.ts)
 * and this module turns user-facing settings into FFmpeg arguments.
 */
import { clamp, lerp } from '../math/easing';

export type Codec = 'h264' | 'hevc' | 'av1' | 'vp9' | 'prores' | 'gif';
export type Vendor = 'nvidia' | 'amd' | 'intel' | 'apple' | 'mediafoundation' | 'cpu';
export type Container = 'mp4' | 'mov' | 'mkv' | 'webm' | 'gif';
export type RateControl = 'quality' | 'vbr' | 'cbr';
export type SpeedPreset = 'quality' | 'balanced' | 'fast';
export type AudioCodec = 'aac' | 'opus' | 'flac' | 'pcm_s16le' | 'none';

export interface EncoderInfo {
  id: string;
  codec: Codec;
  vendor: Vendor;
  hardware: boolean;
  label: string;
  /** Pixel formats this encoder accepts for 8-bit / 10-bit output. */
  pix8: string;
  pix10?: string;
  profiles: string[];
  platforms: Array<'win32' | 'darwin' | 'linux'>;
  note?: string;
}

const W = 'win32' as const;
const M = 'darwin' as const;
const L = 'linux' as const;

export const ENCODERS: EncoderInfo[] = [
  // H.264
  { id: 'h264_nvenc', codec: 'h264', vendor: 'nvidia', hardware: true, label: 'NVIDIA NVENC', pix8: 'yuv420p', profiles: ['high', 'main', 'baseline'], platforms: [W, L] },
  { id: 'h264_amf', codec: 'h264', vendor: 'amd', hardware: true, label: 'AMD AMF', pix8: 'yuv420p', profiles: ['high', 'main', 'constrained_baseline'], platforms: [W, L] },
  { id: 'h264_qsv', codec: 'h264', vendor: 'intel', hardware: true, label: 'Intel Quick Sync', pix8: 'nv12', profiles: ['high', 'main', 'baseline'], platforms: [W, L] },
  { id: 'h264_videotoolbox', codec: 'h264', vendor: 'apple', hardware: true, label: 'Apple VideoToolbox', pix8: 'yuv420p', profiles: ['high', 'main', 'baseline'], platforms: [M] },
  { id: 'h264_mf', codec: 'h264', vendor: 'mediafoundation', hardware: true, label: 'Media Foundation', pix8: 'nv12', profiles: [], platforms: [W], note: 'Pode usar um encoder de software (MFT) quando não há hardware compatível.' },
  { id: 'libx264', codec: 'h264', vendor: 'cpu', hardware: false, label: 'CPU (x264)', pix8: 'yuv420p', pix10: 'yuv420p10le', profiles: ['high', 'main', 'baseline', 'high10'], platforms: [W, M, L] },
  // HEVC
  { id: 'hevc_nvenc', codec: 'hevc', vendor: 'nvidia', hardware: true, label: 'NVIDIA NVENC', pix8: 'yuv420p', pix10: 'p010le', profiles: ['main', 'main10'], platforms: [W, L] },
  { id: 'hevc_amf', codec: 'hevc', vendor: 'amd', hardware: true, label: 'AMD AMF', pix8: 'yuv420p', pix10: 'p010le', profiles: ['main', 'main10'], platforms: [W, L] },
  { id: 'hevc_qsv', codec: 'hevc', vendor: 'intel', hardware: true, label: 'Intel Quick Sync', pix8: 'nv12', pix10: 'p010le', profiles: ['main', 'main10'], platforms: [W, L] },
  { id: 'hevc_videotoolbox', codec: 'hevc', vendor: 'apple', hardware: true, label: 'Apple VideoToolbox', pix8: 'yuv420p', pix10: 'p010le', profiles: ['main', 'main10'], platforms: [M] },
  { id: 'hevc_mf', codec: 'hevc', vendor: 'mediafoundation', hardware: true, label: 'Media Foundation', pix8: 'nv12', profiles: [], platforms: [W], note: 'Pode usar um encoder de software (MFT).' },
  { id: 'libx265', codec: 'hevc', vendor: 'cpu', hardware: false, label: 'CPU (x265)', pix8: 'yuv420p', pix10: 'yuv420p10le', profiles: ['main', 'main10'], platforms: [W, M, L] },
  // AV1
  { id: 'av1_nvenc', codec: 'av1', vendor: 'nvidia', hardware: true, label: 'NVIDIA NVENC (RTX 40+)', pix8: 'yuv420p', pix10: 'p010le', profiles: ['main'], platforms: [W, L] },
  { id: 'av1_amf', codec: 'av1', vendor: 'amd', hardware: true, label: 'AMD AMF (RX 7000+)', pix8: 'yuv420p', pix10: 'p010le', profiles: ['main'], platforms: [W, L] },
  { id: 'av1_qsv', codec: 'av1', vendor: 'intel', hardware: true, label: 'Intel Quick Sync (Arc)', pix8: 'nv12', pix10: 'p010le', profiles: ['main'], platforms: [W, L] },
  { id: 'av1_mf', codec: 'av1', vendor: 'mediafoundation', hardware: true, label: 'Media Foundation', pix8: 'nv12', profiles: [], platforms: [W] },
  { id: 'libsvtav1', codec: 'av1', vendor: 'cpu', hardware: false, label: 'CPU (SVT-AV1)', pix8: 'yuv420p', pix10: 'yuv420p10le', profiles: ['main'], platforms: [W, M, L] },
  { id: 'libaom-av1', codec: 'av1', vendor: 'cpu', hardware: false, label: 'CPU (libaom, lento)', pix8: 'yuv420p', pix10: 'yuv420p10le', profiles: ['main'], platforms: [W, M, L] },
  // VP9
  { id: 'vp9_qsv', codec: 'vp9', vendor: 'intel', hardware: true, label: 'Intel Quick Sync', pix8: 'nv12', pix10: 'p010le', profiles: [], platforms: [W, L] },
  { id: 'libvpx-vp9', codec: 'vp9', vendor: 'cpu', hardware: false, label: 'CPU (libvpx)', pix8: 'yuv420p', pix10: 'yuv420p10le', profiles: [], platforms: [W, M, L] },
  // ProRes
  { id: 'prores_ks', codec: 'prores', vendor: 'cpu', hardware: false, label: 'CPU (prores_ks)', pix8: 'yuv422p10le', pix10: 'yuv422p10le', profiles: ['proxy', 'lt', 'standard', 'hq', '4444'], platforms: [W, M, L] },
  { id: 'prores_videotoolbox', codec: 'prores', vendor: 'apple', hardware: true, label: 'Apple VideoToolbox', pix8: 'p210le', pix10: 'p210le', profiles: ['proxy', 'lt', 'standard', 'hq', '4444'], platforms: [M] },
  // GIF
  { id: 'gif', codec: 'gif', vendor: 'cpu', hardware: false, label: 'GIF (paleta otimizada)', pix8: 'pal8', profiles: [], platforms: [W, M, L] },
];

export const VENDOR_ORDER: Vendor[] = ['nvidia', 'amd', 'intel', 'apple', 'mediafoundation', 'cpu'];

export const CODEC_CONTAINERS: Record<Codec, Container[]> = {
  h264: ['mp4', 'mov', 'mkv'],
  hevc: ['mp4', 'mov', 'mkv'],
  av1: ['mp4', 'mkv', 'webm'],
  vp9: ['webm', 'mkv', 'mp4'],
  prores: ['mov', 'mkv'],
  gif: ['gif'],
};

export const CONTAINER_AUDIO: Record<Container, AudioCodec[]> = {
  mp4: ['aac', 'opus', 'none'],
  mov: ['aac', 'pcm_s16le', 'none'],
  mkv: ['aac', 'opus', 'flac', 'pcm_s16le', 'none'],
  webm: ['opus', 'none'],
  gif: ['none'],
};

export function encoderInfo(id: string): EncoderInfo | undefined {
  return ENCODERS.find((e) => e.id === id);
}

export function encodersForCodec(codec: Codec, platform: NodeJS.Platform | string): EncoderInfo[] {
  return ENCODERS.filter((e) => e.codec === codec && e.platforms.includes(platform as 'win32'))
    .sort((a, b) => VENDOR_ORDER.indexOf(a.vendor) - VENDOR_ORDER.indexOf(b.vendor));
}

export interface VideoQuality {
  rateControl: RateControl;
  /** Abstract quality 0 (smallest) .. 100 (best) used for CRF/CQ/QP modes. */
  quality: number;
  bitrateKbps: number;
  speed: SpeedPreset;
  profile?: string;
  tenBit: boolean;
  /** Keyframe interval in frames (0 = encoder default). */
  gop: number;
}

export interface ExportSettings {
  container: Container;
  codec: Codec;
  encoder: string; // 'auto' or encoder id
  width: number;
  height: number;
  fps: number;
  video: VideoQuality;
  audio: { codec: AudioCodec; bitrateKbps: number; sampleRate: number; channels: 1 | 2 };
  metadata: { title: string; author: string; comment: string };
  gif: { fps: number; width: number; dither: 'sierra2_4a' | 'bayer' | 'floyd_steinberg' | 'none'; loop: boolean };
  /**
   * Only the cursor and click effects, on a transparent background, at the
   * recorded screen's own size and position (no zoom, background or webcam),
   * to lay over another recording (OBS…). ProRes 4444 (.mov) or VP9 (.webm).
   */
  transparent?: boolean;
}

export type TransparentFormat = 'prores' | 'vp9';

/** The alpha-capable format for a transparent export (ProRes 4444 unless VP9 was chosen). */
export function transparentFormat(s: Pick<ExportSettings, 'codec'>): { codec: TransparentFormat; container: Container; encoder: string } {
  return s.codec === 'vp9' ? { codec: 'vp9', container: 'webm', encoder: 'libvpx-vp9' } : { codec: 'prores', container: 'mov', encoder: 'prores_ks' };
}

/** Encoder args for a transparent export (RGBA in, alpha kept). */
export function alphaEncoderArgs(fmt: TransparentFormat, quality: number): string[] {
  if (fmt === 'vp9') return ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-deadline', 'good', '-cpu-used', '3', '-row-mt', '1', '-crf', String(scale(quality, 48, 18)), '-b:v', '0'];
  return ['-c:v', 'prores_ks', '-profile:v', '4', '-vendor', 'apl0', '-alpha_bits', '16', '-pix_fmt', 'yuva444p10le'];
}

/** Map abstract quality to an encoder's native scale (lower value = better). */
function scale(q: number, worst: number, best: number): number {
  return Math.round(lerp(worst, best, clamp(q, 0, 100) / 100));
}

/** Pick the pixel format FFmpeg should hand the encoder. */
export function pixFmtFor(enc: EncoderInfo, tenBit: boolean): string {
  return tenBit && enc.pix10 ? enc.pix10 : enc.pix8;
}

/** Video encoder args (after -c:v). Assumes input is already at target size/fps. */
export function videoEncoderArgs(enc: EncoderInfo, v: VideoQuality, fps: number): string[] {
  const a: string[] = ['-c:v', enc.id];
  const kbps = Math.max(100, Math.round(v.bitrateKbps));
  const br = `${kbps}k`;
  const max = `${Math.round(kbps * 1.5)}k`;
  const buf = `${kbps * 2}k`;
  const gop = v.gop > 0 ? v.gop : Math.round(fps * 2);
  const sp = v.speed;
  const tenBit = v.tenBit && !!enc.pix10;
  const profile = v.profile && enc.profiles.includes(v.profile) ? v.profile : undefined;

  switch (enc.id) {
    case 'libx264':
    case 'libx265': {
      a.push('-preset', sp === 'quality' ? 'slow' : sp === 'balanced' ? 'medium' : 'veryfast');
      if (v.rateControl === 'quality') a.push('-crf', String(scale(v.quality, enc.id === 'libx264' ? 34 : 36, enc.id === 'libx264' ? 14 : 16)));
      else if (v.rateControl === 'vbr') a.push('-b:v', br, '-maxrate', max, '-bufsize', buf);
      else a.push('-b:v', br, '-minrate', br, '-maxrate', br, '-bufsize', buf);
      if (enc.id === 'libx264') a.push('-profile:v', tenBit ? 'high10' : profile ?? 'high');
      else { if (tenBit) a.push('-profile:v', 'main10'); a.push('-tag:v', 'hvc1'); }
      break;
    }
    case 'h264_nvenc':
    case 'hevc_nvenc':
    case 'av1_nvenc': {
      a.push('-preset', sp === 'quality' ? 'p7' : sp === 'balanced' ? 'p5' : 'p2', '-tune', 'hq');
      if (v.rateControl === 'quality') a.push('-rc', 'vbr', '-cq', String(scale(v.quality, 36, 16)), '-b:v', '0');
      else if (v.rateControl === 'vbr') a.push('-rc', 'vbr', '-b:v', br, '-maxrate', max, '-bufsize', buf);
      else a.push('-rc', 'cbr', '-b:v', br, '-bufsize', buf);
      if (sp === 'quality') a.push('-multipass', 'fullres', '-spatial-aq', '1');
      if (enc.id === 'h264_nvenc') a.push('-profile:v', profile ?? 'high');
      if (enc.id === 'hevc_nvenc') { a.push('-profile:v', tenBit ? 'main10' : 'main', '-tag:v', 'hvc1'); }
      break;
    }
    case 'h264_amf':
    case 'hevc_amf':
    case 'av1_amf': {
      a.push('-quality', sp === 'quality' ? 'quality' : sp === 'balanced' ? 'balanced' : 'speed');
      if (v.rateControl === 'quality') {
        const qp = String(scale(v.quality, 34, 16));
        a.push('-rc', 'cqp', '-qp_i', qp, '-qp_p', qp);
        if (enc.id === 'h264_amf') a.push('-qp_b', qp);
      } else if (v.rateControl === 'vbr') a.push('-rc', 'vbr_peak', '-b:v', br, '-maxrate', max);
      else a.push('-rc', 'cbr', '-b:v', br);
      if (enc.id === 'h264_amf' && profile) a.push('-profile:v', profile);
      if (enc.id === 'hevc_amf') a.push('-tag:v', 'hvc1');
      break;
    }
    case 'h264_qsv':
    case 'hevc_qsv':
    case 'av1_qsv':
    case 'vp9_qsv': {
      a.push('-preset', sp === 'quality' ? 'veryslow' : sp === 'balanced' ? 'medium' : 'veryfast');
      if (v.rateControl === 'quality') a.push('-global_quality', String(scale(v.quality, 36, 18)));
      else if (v.rateControl === 'vbr') a.push('-b:v', br, '-maxrate', max);
      else a.push('-b:v', br, '-maxrate', br, '-bufsize', buf);
      if (enc.id === 'h264_qsv' && profile) a.push('-profile:v', profile);
      if (enc.id === 'hevc_qsv') a.push('-tag:v', 'hvc1');
      break;
    }
    case 'h264_mf':
    case 'hevc_mf':
    case 'av1_mf': {
      a.push('-hw_encoding', '1');
      if (v.rateControl === 'quality') a.push('-rate_control', 'quality', '-quality', String(Math.round(clamp(v.quality, 1, 100))));
      else if (v.rateControl === 'vbr') a.push('-rate_control', 'u_vbr', '-b:v', br);
      else a.push('-rate_control', 'cbr', '-b:v', br);
      a.push('-scenario', 'display_remoting');
      if (enc.id === 'hevc_mf') a.push('-tag:v', 'hvc1');
      break;
    }
    case 'h264_videotoolbox':
    case 'hevc_videotoolbox': {
      a.push('-allow_sw', '0', '-realtime', sp === 'fast' ? '1' : '0');
      if (v.rateControl === 'quality') a.push('-q:v', String(Math.round(clamp(v.quality, 1, 100))));
      else a.push('-b:v', br, '-maxrate', v.rateControl === 'cbr' ? br : max);
      if (profile) a.push('-profile:v', profile);
      if (enc.id === 'hevc_videotoolbox') a.push('-tag:v', 'hvc1');
      break;
    }
    case 'libsvtav1': {
      a.push('-preset', sp === 'quality' ? '4' : sp === 'balanced' ? '7' : '10');
      if (v.rateControl === 'quality') a.push('-crf', String(scale(v.quality, 50, 20)));
      else a.push('-b:v', br, '-svtav1-params', v.rateControl === 'cbr' ? 'rc=2' : 'rc=1');
      break;
    }
    case 'libaom-av1': {
      a.push('-cpu-used', sp === 'quality' ? '4' : sp === 'balanced' ? '6' : '8', '-row-mt', '1');
      if (v.rateControl === 'quality') a.push('-crf', String(scale(v.quality, 50, 20)), '-b:v', '0');
      else a.push('-b:v', br);
      break;
    }
    case 'libvpx-vp9': {
      a.push('-deadline', sp === 'fast' ? 'realtime' : 'good', '-cpu-used', sp === 'quality' ? '1' : sp === 'balanced' ? '3' : '6', '-row-mt', '1');
      if (v.rateControl === 'quality') a.push('-crf', String(scale(v.quality, 48, 18)), '-b:v', '0');
      else if (v.rateControl === 'vbr') a.push('-b:v', br, '-maxrate', max);
      else a.push('-b:v', br, '-minrate', br, '-maxrate', br);
      break;
    }
    case 'prores_ks':
    case 'prores_videotoolbox': {
      const p = profile ?? (v.quality >= 85 ? 'hq' : v.quality >= 60 ? 'standard' : v.quality >= 35 ? 'lt' : 'proxy');
      const idx = ['proxy', 'lt', 'standard', 'hq', '4444'].indexOf(p);
      a.push('-profile:v', String(Math.max(0, idx)));
      if (enc.id === 'prores_ks') a.push('-vendor', 'apl0');
      break;
    }
    default:
      break;
  }
  if (!enc.id.startsWith('prores') && enc.codec !== 'gif') a.push('-g', String(gop));
  a.push('-pix_fmt', pixFmtFor(enc, tenBit));
  return a;
}

export function audioEncoderArgs(audio: ExportSettings['audio'], container: Container): string[] {
  if (audio.codec === 'none' || container === 'gif') return ['-an'];
  const a = ['-c:a', audio.codec === 'pcm_s16le' ? 'pcm_s16le' : audio.codec === 'opus' ? 'libopus' : audio.codec];
  if (audio.codec === 'aac' || audio.codec === 'opus') a.push('-b:a', `${Math.round(audio.bitrateKbps)}k`);
  const sr = audio.codec === 'opus' ? 48000 : audio.sampleRate;
  a.push('-ar', String(sr), '-ac', String(audio.channels));
  return a;
}

export function metadataArgs(m: ExportSettings['metadata'], appName: string, now = new Date()): string[] {
  const a: string[] = [];
  if (m.title) a.push('-metadata', `title=${m.title}`);
  if (m.author) a.push('-metadata', `artist=${m.author}`, '-metadata', `author=${m.author}`);
  if (m.comment) a.push('-metadata', `comment=${m.comment}`);
  a.push('-metadata', `encoder_app=${appName}`, '-metadata', `creation_time=${now.toISOString()}`);
  return a;
}

export function containerArgs(container: Container): string[] {
  if (container === 'mp4' || container === 'mov') return ['-movflags', '+faststart'];
  return [];
}

/** GIF: palette generation + use in a single filter graph. */
export function gifFilter(g: ExportSettings['gif']): string {
  const dither = g.dither === 'bayer' ? 'bayer:bayer_scale=3' : g.dither;
  return `fps=${g.fps},scale=${g.width}:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=${dither}:diff_mode=rectangle`;
}

export const FILE_EXT: Record<Container, string> = { mp4: 'mp4', mov: 'mov', mkv: 'mkv', webm: 'webm', gif: 'gif' };

/** Ensure even dimensions (required by 4:2:0 encoders). */
export const even = (n: number): number => { const r = Math.max(2, Math.round(n)); return r % 2 === 0 ? r : r - 1; };

export interface QualityProfile { id: 'best' | 'balanced' | 'fast' | 'small' | 'custom'; label: string; codec: Codec; video: Omit<VideoQuality, 'profile'> }

export const QUALITY_PROFILES: QualityProfile[] = [
  { id: 'best', label: 'Melhor qualidade', codec: 'h264', video: { rateControl: 'quality', quality: 88, bitrateKbps: 20000, speed: 'quality', tenBit: false, gop: 0 } },
  { id: 'balanced', label: 'Equilibrado', codec: 'h264', video: { rateControl: 'quality', quality: 74, bitrateKbps: 12000, speed: 'balanced', tenBit: false, gop: 0 } },
  { id: 'fast', label: 'Exportação rápida', codec: 'h264', video: { rateControl: 'quality', quality: 68, bitrateKbps: 10000, speed: 'fast', tenBit: false, gop: 0 } },
  { id: 'small', label: 'Menor tamanho', codec: 'hevc', video: { rateControl: 'quality', quality: 55, bitrateKbps: 4000, speed: 'quality', tenBit: false, gop: 0 } },
];

/** Suggested bitrate for a resolution/fps (kbps), used when switching to bitrate modes. */
export function suggestedBitrate(width: number, height: number, fps: number, codec: Codec): number {
  const px = width * height * fps;
  const bpp = codec === 'h264' ? 0.1 : codec === 'hevc' || codec === 'vp9' ? 0.065 : codec === 'av1' ? 0.05 : 0.5;
  return Math.round((px * bpp) / 1000 / 500) * 500 || 2000;
}
