/**
 * Export audio mix as an FFmpeg filter graph (pure, testable).
 *
 * Each recorded stream is cut per timeline segment (atrim), padded/trimmed to
 * the segment's exact output duration (keeps A/V sync), time-stretched with
 * atempo (pitch preserved; speed ramps are played in short pieces, each at its
 * own speed), concatenated, then volume + fades. Cuts get a fade of a few
 * milliseconds so they do not click. Music is looped/trimmed and optionally
 * ducked under detected speech. Everything is mixed without normalisation and
 * limited to avoid clipping.
 *
 * The graph grows with the number of cuts, so the export passes it to FFmpeg in
 * a file (a Windows command line stops at 32k characters).
 */
import type { AudioTrackSettings, CapturedStream, Segment, ScreenStream } from '@shared/project';
import { clipToOutput, segOutDur, segOutStart } from '../time/timeline';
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
  music?: {
    inputIndex: number;
    settings: AudioTrackSettings & { offset: number; loop: boolean; duckOnVoice: number };
    /** Output time (s) at which this export starts (partial exports). */
    skip?: number;
  };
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

/** Ramp (s) of the music dip before and after speech. */
export const DUCK_RAMP = 0.15;

type Range = { start: number; end: number };

/** Sort and join speech ranges whose dips would touch (the music does not come back up in between). */
export function mergeSpeech(speech: ReadonlyArray<Range>): Range[] {
  const out: Range[] = [];
  for (const s of [...speech].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && s.start - last.end <= 2 * DUCK_RAMP) last.end = Math.max(last.end, s.end);
    else out.push({ start: s.start, end: s.end });
  }
  return out;
}

/** How much the music is dipped at time t (0 = full volume, 1 = fully ducked), for merged ranges. */
export function duckAmount(merged: ReadonlyArray<Range>, t: number): number {
  let d = 0;
  for (const s of merged) d = Math.max(d, Math.min(1, (t - s.start + DUCK_RAMP) / DUCK_RAMP, (s.end + DUCK_RAMP - t) / DUCK_RAMP));
  return d;
}

/**
 * Volume envelope that dips to `level` during speech with 150 ms ramps. Merged
 * ranges never overlap, so a flat sum works; nesting one max() per range breaks
 * FFmpeg's expression parser at about 100 ranges.
 */
export function duckExpression(speech: Range[], level: number): string {
  if (!speech.length) return '1';
  const r = DUCK_RAMP;
  const terms = mergeSpeech(speech).map((s) => `clip(min((t-${f(s.start - r)})/${r}\\,(${f(s.end + r)}-t)/${r})\\,0\\,1)`);
  return `1-${f(1 - level)}*min(1\\,${terms.join('+')})`;
}

/** Length (s) of the fade on each side of a cut. */
const CUT_FADE = 0.006;

/** Pads or trims to exactly `d` seconds. */
const exactly = (d: number) => [`apad=whole_dur=${f(d)}`, `atrim=duration=${f(d)}`, 'asetpts=PTS-STARTPTS'];

/** Output length (s) of the constant-speed pieces a ramp is played in, and how much neighbours overlap. */
const RAMP_PIECE = 0.25;
const RAMP_OVERLAP = 0.02;

/**
 * Plays `seg` (label `from`, starting at the segment's first sample) in its exact
 * output duration and appends the filters to `parts`. A ramp is a series of short
 * constant-speed pieces, crossfaded: changing atempo's speed on the fly with
 * asendcmd drops ~10 ms per change, which adds up to visible lip-sync error.
 */
function stretch(parts: string[], seg: Segment, from: string, tag: string, before: string[], after: string[], out: string): void {
  const D = segOutDur(seg);
  const ramp = seg.speedEnd !== undefined && Math.abs(seg.speedEnd - seg.speed) > 1e-6;
  const n = ramp ? Math.min(120, Math.round(D / RAMP_PIECE)) : 1;
  if (n < 2) {
    parts.push(`${from}${[...before, ...atempoChain((seg.srcEnd - seg.srcStart) / D), ...exactly(D), ...after].join(',')}${out}`);
    return;
  }
  parts.push(`${from}${[...before, `asplit=${n}`].join(',')}${Array.from({ length: n }, (_, k) => `[${tag}i${k}]`).join('')}`);
  const d = D / n;
  let joined = `[${tag}p0]`;
  for (let k = 0; k < n; k++) {
    const p = clipToOutput([seg], k * d, (k + 1) * d)[0];
    const speed = (p.srcEnd - p.srcStart) / d;
    const len = d + (k < n - 1 ? RAMP_OVERLAP : 0);
    // read a little more than needed: atempo swallows part of its last window
    parts.push(`[${tag}i${k}]${[`atrim=start=${f(p.srcStart - seg.srcStart)}:end=${f(p.srcStart - seg.srcStart + (len + 0.05) * speed)}`, 'asetpts=PTS-STARTPTS', ...atempoChain(speed), ...exactly(len)].join(',')}[${tag}p${k}]`);
    if (k === 0) continue;
    const next = k === n - 1 ? `[${tag}r]` : `[${tag}c${k}]`;
    parts.push(`${joined}[${tag}p${k}]acrossfade=d=${RAMP_OVERLAP}:c1=tri:c2=tri${next}`);
    joined = next;
  }
  parts.push(`[${tag}r]${[...exactly(D), ...after].join(',')}${out}`);
}

/**
 * One label per range of an input, each holding only that range from time 0.
 * Ranges that do not overlap come out of a single asegment pass; one atrim per
 * range would make FFmpeg read the whole recording once per cut (300 cuts of a
 * 10-minute recording: 30 s instead of 0.4 s).
 */
function cutInput(parts: string[], input: number, ranges: Array<[number, number]>, tag: string): Array<{ from: string; before: string[] }> {
  const own = ([a, b]: [number, number]) => ({ from: `[${input}:a]`, before: [`atrim=start=${f(a)}:end=${f(b)}`, 'asetpts=PTS-STARTPTS'] });
  const out = ranges.map(own);
  const order = ranges.map((_, i) => i).filter((i) => ranges[i][1] - ranges[i][0] > 1e-3).sort((x, y) => ranges[x][0] - ranges[y][0]);
  const marks: number[] = [];
  const pieceOf = new Map<number, number>(); // piece index → range index
  let end = 0;
  for (const i of order) {
    const [a, b] = ranges[i];
    if (a < end - 1e-6) continue; // shown twice: keeps its own atrim
    if (a > end + 1e-6) marks.push(a);
    pieceOf.set(marks.length, i);
    marks.push(b);
    end = b;
  }
  if (pieceOf.size < 2) return out;
  parts.push(`[${input}:a]asegment=timestamps='${marks.map(f).join('|')}'${Array.from({ length: marks.length + 1 }, (_, k) => `[${tag}a${k}]`).join('')}`);
  for (let k = 0; k <= marks.length; k++) {
    const i = pieceOf.get(k);
    if (i === undefined) parts.push(`[${tag}a${k}]anullsink`);
    else out[i] = { from: `[${tag}a${k}]`, before: ['asetpts=PTS-STARTPTS'] };
  }
  return out;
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
    const spans = m.segments.map((seg): [number, number] => [projectToStream(m.screen, st.stream, seg.srcStart), projectToStream(m.screen, st.stream, seg.srcEnd)]);
    const cuts = cutInput(parts, st.inputIndex, spans.map(([a, b]): [number, number] => [Math.max(0, a), Math.max(0, b)]), `s${k}`);
    m.segments.forEach((seg, i) => {
      const D = segOutDur(seg);
      const lab = `s${k}g${i}`;
      if (!(D > 0)) { if (cuts[i].from !== `[${st.inputIndex}:a]`) parts.push(`${cuts[i].from}anullsink`); return; }
      const [a, b] = spans[i];
      const before = [...cuts[i].before, fmt];
      // portion before the stream started → leading silence
      const lead = a < 0 ? Math.min(-a, b - a) : 0;
      if (lead > 0) before.push(`adelay=${Math.round(lead * 1000)}:all=1`);
      const after: string[] = [];
      // a real cut (not a plain split) would click: a few ms of fade on each side
      const joined = (x: Segment, y: Segment) => Math.abs(x.srcEnd - y.srcStart) < 1e-3;
      if (D > CUT_FADE * 4) {
        if (i > 0 && !joined(m.segments[i - 1], seg)) after.push(`afade=t=in:st=0:d=${CUT_FADE}`);
        if (i < m.segments.length - 1 && !joined(seg, m.segments[i + 1])) after.push(`afade=t=out:st=${f(D - CUT_FADE)}:d=${CUT_FADE}`);
      }
      stretch(parts, seg, cuts[i].from, lab, before, after, `[${lab}]`);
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
    // skip the intro first and loop what is left: the skipped part must not come back
    const chain = [fmt, `atrim=start=${f(Math.max(0, ms.offset))}`, 'asetpts=PTS-STARTPTS'];
    if (ms.loop) chain.push('aloop=loop=-1:size=2147483647');
    if (m.music.skip) chain.push(`atrim=start=${f(m.music.skip)}`, 'asetpts=PTS-STARTPTS');
    chain.push(`apad=whole_dur=${f(total)}`, `atrim=duration=${f(total)}`, `volume=${f(ms.volume)}`);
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
