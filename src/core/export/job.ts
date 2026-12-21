/** Full FFmpeg command for an export: raw RGBA frames on stdin + audio files. */
import { alphaEncoderArgs, audioEncoderArgs, containerArgs, gifFilter, metadataArgs, transparentFormat, videoEncoderArgs, type EncoderInfo, type ExportSettings } from './encoders';

export interface AudioFileInput { path: string; loop?: boolean }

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
  appName: string;
}

export function buildExportArgs(j: ExportJobSpec): string[] {
  const a = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-progress', 'pipe:1', '-stats_period', '0.5', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${j.width}x${j.height}`, '-r', String(j.fps), '-i', 'pipe:0'];
  if (j.settings.transparent) {
    // cursor layer only: keep the alpha channel, no audio
    const fmt = transparentFormat(j.settings);
    a.push(...alphaEncoderArgs(fmt.codec, j.settings.video.quality), '-an', ...metadataArgs(j.settings.metadata, j.appName), ...containerArgs(fmt.container));
    a.push('-t', (Math.round(j.duration * 1000) / 1000).toString(), j.outPath);
    return a;
  }
  const isGif = j.settings.container === 'gif';
  if (!isGif) for (const f of j.audioFiles) { if (f.loop) a.push('-stream_loop', '-1'); a.push('-i', f.path); }

  if (isGif) {
    a.push('-filter_complex', `[0:v]${gifFilter(j.settings.gif)}`, '-loop', j.settings.gif.loop ? '0' : '-1', '-an');
  } else {
    if (j.audioGraph) a.push('-filter_complex', j.audioGraph.filter, '-map', '0:v', '-map', j.audioGraph.outLabel);
    // explicit BT.709 limited-range conversion from the RGBA frames
    const yuv = j.encoder.codec !== 'prores';
    a.push('-vf', yuv ? 'scale=in_range=pc:out_range=tv:out_color_matrix=bt709:flags=bicubic' : 'scale=out_color_matrix=bt709');
    a.push(...videoEncoderArgs(j.encoder, j.settings.video, j.fps));
    a.push('-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv');
    a.push(...(j.audioGraph ? audioEncoderArgs(j.settings.audio, j.settings.container) : ['-an']));
    a.push(...metadataArgs(j.settings.metadata, j.appName), ...containerArgs(j.settings.container));
  }
  a.push('-t', (Math.round(j.duration * 1000) / 1000).toString(), j.outPath);
  return a;
}
