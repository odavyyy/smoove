/**
 * Export audio mix as an FFmpeg filter graph (pure, testable).
 *
 * Each recorded stream is cut per timeline segment (atrim), padded/trimmed to
 * the segment's exact output duration (keeps A/V sync), time-stretched with
 * atempo (pitch preserved; speed ramps use the segment's average speed, which
 * yields the exact output length), concatenated, then volume + fades. Music is
 * looped/trimmed and optionally ducked under detected speech. Everything is
 * mixed without normalisation and limited to avoid clipping.
 */
import type { AudioTrackSettings, CapturedStream, Segment, ScreenStream } from '@shared/project';
import { segOutDur, segOutStart } from '../time/timeline';
import { projectToStream } from '../time/clock';

export interface MixStream {
  inputIndex: number; // ffmpeg input index
  stream: CapturedStream;
  settings: AudioTrackSettings;
  label: string;
}

export interface MixInput {
  screen: ScreenStream;
  segments: Segment[];
  streams: MixStream[];
  music?: { inputIndex: number; settings: AudioTrackSettings & { offset: number; loop: boolean; duckOnVoice: number } };
  /** Pre-rendered click track already on the output timeline. */
  clicks?: { inputIndex: number; volume: number };
  /** Speech ranges in OUTPUT time (for music ducking). */
  speechOut?: Array<{ start: number; end: number }>;
  sampleRate: number;
}

const f = (n: number) => (Math.round(n * 1e6) / 1e6).toString();

/** atempo accepts 0.5..100 per instance; chain for values below 0.5. */
export function atempoChain(speed: number): string[] {
  const out: string[] = [];
  let s = speed;
  if (Math.abs(s - 1) < 1e-6) return out;
  while (s < 0.5) { out.push('atempo=0.5'); s /= 0.5; }
  while (s > 100) { out.push('atempo=100'); s /= 100; }
  out.push(`atempo=${f(s)}`);
  return out;
}

function fades(s: AudioTrackSettings, total: number): string[] {
  const o: string[] = [];
  if (s.fadeIn > 0) o.push(`afade=t=in:st=0:d=${f(Math.min(s.fadeIn, total))}`);
  if (s.fadeOut > 0) o.push(`afade=t=out:st=${f(Math.max(0, total - s.fadeOut))}:d=${f(Math.min(s.fadeOut, total))}`);
  return o;
}

/** Volume envelope that dips to `level` during speech with 150 ms ramps. */
export function duckExpression(speech: Array<{ start: number; end: number }>, level: number): string {
  if (!speech.length) return '1';
  const r = 0.15;
  // d = max over ranges of a trapezoid 0→1→0; volume = 1 - (1-level)*d
  const terms = speech.map((s) =>
    `clip(min((t-${f(s.start - r)})/${r}\\,(${f(s.end + r)}-t)/${r})\\,0\\,1)`);
  const d = terms.reduce((acc, x) => (acc ? `max(${acc}\\,${x})` : x), '');
  return `1-${f(1 - level)}*${d}`;
}

export function buildAudioGraph(m: MixInput): { filter: string; outLabel: string } | null {
  const parts: string[] = [];
  const mixLabels: string[] = [];
  const total = m.segments.reduce((a, s) => a + segOutDur(s), 0);
  if (!(total > 0)) return null;
  const fmt = `aformat=sample_rates=${m.sampleRate}:channel_layouts=stereo`;

  m.streams.forEach((st, k) => {
    if (!st.settings.enabled || st.settings.volume <= 0) return;
    const segLabels: string[] = [];
    m.segments.forEach((seg, i) => {
      const D = segOutDur(seg);
      if (!(D > 0)) return;
      const a = projectToStream(m.screen, st.stream, seg.srcStart);
      const b = projectToStream(m.screen, st.stream, seg.srcEnd);
      const span = seg.srcEnd - seg.srcStart;
      const avg = span / D;
      const lab = `s${k}g${i}`;
      const chain: string[] = [];
      // portion before the stream started → leading silence
      const lead = a < 0 ? Math.min(-a, b - a) : 0;
      chain.push(`atrim=start=${f(Math.max(0, a))}:end=${f(Math.max(0, b))}`, 'asetpts=PTS-STARTPTS', fmt);
      if (lead > 0) chain.push(`adelay=${Math.round(lead * 1000)}:all=1`);
      chain.push(...atempoChain(avg));
      chain.push(`apad=whole_dur=${f(D)}`, `atrim=duration=${f(D)}`, 'asetpts=PTS-STARTPTS');
      parts.push(`[${st.inputIndex}:a]${chain.join(',')}[${lab}]`);
      segLabels.push(`[${lab}]`);
    });
    if (!segLabels.length) return;
    const out = `st${k}`;
    const post = [`volume=${f(st.settings.volume)}`, ...fades(st.settings, total)];
    if (segLabels.length === 1) parts.push(`${segLabels[0]}${post.join(',')}[${out}]`);
    else parts.push(`${segLabels.join('')}concat=n=${segLabels.length}:v=0:a=1,${post.join(',')}[${out}]`);
    mixLabels.push(`[${out}]`);
  });

  if (m.music && m.music.settings.enabled && m.music.settings.volume > 0) {
    const ms = m.music.settings;
    const chain = [fmt, `atrim=start=${f(Math.max(0, ms.offset))}`, 'asetpts=PTS-STARTPTS', `apad=whole_dur=${f(total)}`, `atrim=duration=${f(total)}`, `volume=${f(ms.volume)}`];
    if (ms.duckOnVoice > 0 && m.speechOut?.length) chain.push(`volume='${duckExpression(m.speechOut, 1 - ms.duckOnVoice)}':eval=frame`);
    chain.push(...fades(ms, total));
    parts.push(`[${m.music.inputIndex}:a]${chain.join(',')}[mus]`);
    mixLabels.push('[mus]');
  }

  if (m.clicks && m.clicks.volume > 0) {
    parts.push(`[${m.clicks.inputIndex}:a]${fmt},apad=whole_dur=${f(total)},atrim=duration=${f(total)},volume=${f(m.clicks.volume)}[clk]`);
    mixLabels.push('[clk]');
  }

  if (!mixLabels.length) return null;
  if (mixLabels.length === 1) parts.push(`${mixLabels[0]}alimiter=limit=0.97:level=false[aout]`);
  else parts.push(`${mixLabels.join('')}amix=inputs=${mixLabels.length}:normalize=0:duration=longest,alimiter=limit=0.97:level=false[aout]`);
  return { filter: parts.join(';'), outLabel: '[aout]' };
}

/** Map speech ranges from source (project) time to output time through the edit. */
export function speechToOutput(segments: Segment[], speech: Array<{ start: number; end: number }>): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  segments.forEach((seg, i) => {
    const base = segOutStart(segments, i);
    const D = segOutDur(seg);
    for (const s of speech) {
      const a = Math.max(s.start, seg.srcStart);
      const b = Math.min(s.end, seg.srcEnd);
      if (b <= a) continue;
      // linear approximation inside ramps is fine for ducking envelopes
      const span = seg.srcEnd - seg.srcStart;
      out.push({ start: base + ((a - seg.srcStart) / span) * D, end: base + ((b - seg.srcStart) / span) * D });
    }
  });
  return out.sort((x, y) => x.start - y.start);
}
