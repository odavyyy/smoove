/** Full FFmpeg command for an export: raw frames (NV12 or RGBA) on stdin + audio files. */
import { alphaEncoderArgs, audioEncoderArgs, containerArgs, gifFilter, metadataArgs, transparentFormat, videoEncoderArgs, type EncoderInfo, type ExportSettings } from './encoders';

export interface AudioFileInput { path: string }

export interface ExportJobSpec {
  settings: ExportSettings;
  encoder: EncoderInfo;
  width: number;
  height: number;
  fps: number;
  duration: number;
  outPath: string;
  audioFiles: AudioFileInput[]; // become inputs 1..n in order
  audioGraph: { filter: string; outLabel: string } | null;
  /** File holding audioGraph.filter (it can be longer than a command line allows). */
  graphFile?: string;
  /** What arrives on stdin: 'nv12' is already BT.709 limited range (converted on the GPU). */
  input?: 'rgba' | 'nv12';
  appName: string;
}

/** The GPU converts to 8-bit 4:2:0; everything else needs the full RGBA frame. */
export function acceptsNv12(s: ExportSettings, enc: EncoderInfo): boolean {
  return !s.transparent && s.container !== 'gif' && enc.codec !== 'gif' && enc.codec !== 'prores' && !(s.video.tenBit && enc.pix10);
}

/** Encoders that read NV12 directly; the others get it split into planes (yuv420p) by FFmpeg. */
const NV12_NATIVE = /_(nvenc|amf|qsv|mf)$|^libx264$/;

export function buildExportArgs(j: ExportJobSpec): string[] {
  const nv12 = j.input === 'nv12';
  const a = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-progress', 'pipe:1', '-stats_period', '0.5', '-y',
    '-f', 'rawvideo', '-pix_fmt', nv12 ? 'nv12' : 'rgba', ...(nv12 ? ['-color_range', 'tv', '-colorspace', 'bt709'] : []), '-s', `${j.width}x${j.height}`, '-r', String(j.fps), '-i', 'pipe:0'];
  if (j.settings.transparent) {
    // cursor layer only: keep the alpha channel, no audio
    const fmt = transparentFormat(j.settings);
    a.push(...alphaEncoderArgs(fmt.codec, j.settings.video.quality), '-an', ...metadataArgs(j.settings.metadata, j.appName), ...containerArgs(fmt.container));
    a.push('-t', (Math.round(j.duration * 1000) / 1000).toString(), j.outPath);
    return a;
  }
  const isGif = j.settings.container === 'gif';
  if (!isGif) for (const f of j.audioFiles) a.push('-i', f.path);

  if (isGif) {
    a.push('-filter_complex', `[0:v]${gifFilter(j.settings.gif)}`, '-loop', j.settings.gif.loop ? '0' : '-1', '-an');
  } else {
    if (j.audioGraph) a.push(...(j.graphFile ? ['-filter_complex_script', j.graphFile] : ['-filter_complex', j.audioGraph.filter]), '-map', '0:v', '-map', j.audioGraph.outLabel);
    // explicit BT.709 limited-range conversion from the RGBA frames (NV12 comes converted)
    const yuv = j.encoder.codec !== 'prores';
    if (!nv12) a.push('-vf', yuv ? 'scale=in_range=pc:out_range=tv:out_color_matrix=bt709:flags=bicubic' : 'scale=out_color_matrix=bt709');
    a.push(...videoEncoderArgs(j.encoder, j.settings.video, j.fps));
    if (nv12 && NV12_NATIVE.test(j.encoder.id)) a[a.lastIndexOf('-pix_fmt') + 1] = 'nv12';
    a.push('-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv');
    a.push(...(j.audioGraph ? audioEncoderArgs(j.settings.audio, j.settings.container) : ['-an']));
    a.push(...metadataArgs(j.settings.metadata, j.appName), ...containerArgs(j.settings.container));
  }
  a.push('-t', (Math.round(j.duration * 1000) / 1000).toString(), j.outPath);
  return a;
}
