/**
 * Voice Activity Detection (DSP, no model). Designed to reject steady
 * background noise (fans, hum, hiss) and short transients (keyboard, clicks):
 *
 *  1. 16 kHz mono, 20 ms frames (10 ms hop), Hann window, radix-2 FFT (512).
 *  2. Features per frame:
 *     - speech-band energy (300–3400 Hz) in dB
 *     - adaptive noise floor (slow-rising minimum tracker)  → SNR
 *     - spectral flatness in the speech band (noise ≈ flat, voice ≈ peaky)
 *     - band ratio: speech-band / full-band energy
 *     - harmonicity: normalized autocorrelation peak in the 80–400 Hz pitch range
 *  3. Frame score = weighted mix → probability-like value 0..1.
 *  4. Hysteresis + minimum speech / minimum silence (hangover) → segments.
 *
 * Output also includes a smoothed intensity envelope (0..1) usable for
 * audio-reactive effects.
 */
import type { VadData } from '@shared/project';
import { clamp } from '../math/easing';

export const VAD_SAMPLE_RATE = 16000;
const FRAME = 320; // 20 ms
const HOP = 160;   // 10 ms
const NFFT = 512;

export interface VadOptions {
  /** 0 (strict) .. 1 (very sensitive). */
  sensitivity: number;
  minSpeech: number;  // s
  minSilence: number; // s
}

export interface VadFrameFeatures {
  energyDb: number;
  snrDb: number;
  flatness: number;
  bandRatio: number;
  harmonicity: number;
  score: number;
}

/** Simple linear-interpolation resampler + downmix to mono. */
export function toMono16k(channels: Float32Array[], sampleRate: number): Float32Array {
  const len = channels[0]?.length ?? 0;
  const mono = new Float32Array(len);
  for (const ch of channels) for (let i = 0; i < len; i++) mono[i] += ch[i] / channels.length;
  if (sampleRate === VAD_SAMPLE_RATE) return mono;
  // anti-alias with a cheap moving average when downsampling
  const ratio = sampleRate / VAD_SAMPLE_RATE;
  const taps = Math.max(1, Math.round(ratio));
  const filtered = new Float32Array(len);
  let acc = 0;
  for (let i = 0; i < len; i++) {
    acc += mono[i];
    if (i >= taps) acc -= mono[i - taps];
    filtered[i] = acc / Math.min(i + 1, taps);
  }
  const outLen = Math.floor(len / ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const p = i * ratio;
    const k = Math.floor(p);
    const f = p - k;
    out[i] = filtered[k] * (1 - f) + (filtered[Math.min(k + 1, len - 1)] ?? 0) * f;
  }
  return out;
}

// --- FFT (iterative radix-2, in place) ---------------------------------------
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k + len / 2] = re[i + k] - ar;
        im[i + k + len / 2] = im[i + k] - ai;
        re[i + k] += ar;
        im[i + k] += ai;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));

/** Compute per-frame features + score for 16 kHz mono audio. */
export function analyzeFrames(pcm: Float32Array, sensitivity: number): VadFrameFeatures[] {
  const hann = new Float64Array(FRAME);
  for (let i = 0; i < FRAME; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1));
  const binHz = VAD_SAMPLE_RATE / NFFT;
  const b0 = Math.round(300 / binHz);
  const b1 = Math.round(3400 / binHz);
  const re = new Float64Array(NFFT);
  const im = new Float64Array(NFFT);
  const out: VadFrameFeatures[] = [];
  let floorDb = -60; // adaptive noise floor (speech band)
  let first = true;
  const sens = clamp(sensitivity, 0, 1);
  const snrThreshold = 4 + (1 - sens) * 10; // dB above floor regarded as "clearly above noise"
  const minLag = Math.floor(VAD_SAMPLE_RATE / 400);
  const maxLag = Math.ceil(VAD_SAMPLE_RATE / 80);

  for (let start = 0; start + FRAME <= pcm.length; start += HOP) {
    re.fill(0); im.fill(0);
    for (let i = 0; i < FRAME; i++) re[i] = pcm[start + i] * hann[i];
    fft(re, im);
    let band = 0; let full = 1e-12; let logSum = 0; let linSum = 0; let cnt = 0;
    for (let k = 1; k < NFFT / 2; k++) {
      const p = re[k] * re[k] + im[k] * im[k] + 1e-12;
      full += p;
      if (k >= b0 && k <= b1) { band += p; logSum += Math.log(p); linSum += p; cnt++; }
    }
    const energyDb = 10 * Math.log10(band / FRAME + 1e-12);
    const flatness = Math.exp(logSum / cnt) / (linSum / cnt); // 0 (tonal) .. 1 (flat)
    const bandRatio = band / full;

    // harmonicity: normalized autocorrelation over the pitch range (time domain).
    // Skipped for frames clearly at the noise floor (the expensive part).
    let r0 = 1e-12;
    for (let i = 0; i < FRAME; i++) r0 += pcm[start + i] * pcm[start + i];
    let best = 0;
    const worthIt = first || energyDb - floorDb > snrThreshold - 6;
    for (let lag = minLag; worthIt && lag <= Math.min(maxLag, FRAME - 1); lag++) {
      let r = 0;
      for (let i = 0; i + lag < FRAME; i++) r += pcm[start + i] * pcm[start + i + lag];
      // unbiased ACF normalized by whole-frame energy: a lone transient
      // (keyboard, click) can't look periodic the way it can with local norms
      const c = (r / r0) * (FRAME / (FRAME - lag));
      if (c > best) best = c;
    }
    const harmonicity = r0 > 1e-8 ? clamp(best, 0, 1) : 0;

    // noise floor: fast to fall, slow to rise (≈ +1.5 dB/s at 100 frames/s)
    if (first) { floorDb = energyDb; first = false; }
    if (energyDb < floorDb) floorDb = floorDb * 0.7 + energyDb * 0.3;
    else floorDb += 0.015;
    const snrDb = energyDb - floorDb;

    const absFloor = -95 + sens * 15; // absolute silence gate (very quiet input ≠ speech)
    const zSnr = (snrDb - snrThreshold) / 3;
    const zFlat = (0.45 - flatness) / 0.12;
    const zHarm = (harmonicity - 0.45) / 0.12;
    const zBand = (bandRatio - 0.45) / 0.15;
    let score = sigmoid(1.6 * zSnr + 0.9 * zFlat + 1.1 * zHarm + 0.5 * zBand - 0.4);
    if (energyDb < absFloor) score = 0;
    out.push({ energyDb, snrDb, flatness, bandRatio, harmonicity, score });
  }
  return out;
}

/** Hysteresis + min speech/silence → segments (seconds). */
export function segmentScores(
  scores: ArrayLike<number>, frameRate: number, opts: VadOptions,
): Array<{ start: number; end: number }> {
  const on = 0.6 - clamp(opts.sensitivity, 0, 1) * 0.2;
  const off = on - 0.25;
  const segs: Array<{ start: number; end: number }> = [];
  let speaking = false;
  let segStart = 0;
  let lastVoice = 0;
  let above = 0; // consecutive frames above the onset threshold
  const onsetFrames = Math.max(2, Math.round(0.05 * frameRate)); // 50 ms sustained
  // smooth scores over 3 frames to kill single-frame spikes (keyboard clicks)
  const sm = (i: number): number => {
    const a = scores[Math.max(0, i - 1)]; const b = scores[i]; const c = scores[Math.min(scores.length - 1, i + 1)];
    return (a + 2 * b + c) / 4;
  };
  for (let i = 0; i < scores.length; i++) {
    const t = i / frameRate;
    const s = sm(i);
    above = s >= on ? above + 1 : 0;
    if (!speaking && above >= onsetFrames) {
      speaking = true; segStart = t - (onsetFrames - 1) / frameRate; lastVoice = t;
    }
    else if (speaking) {
      if (s >= off) lastVoice = t;
      else if (t - lastVoice >= opts.minSilence) {
        segs.push({ start: segStart, end: lastVoice + 1 / frameRate });
        speaking = false;
      }
    }
  }
  if (speaking) segs.push({ start: segStart, end: lastVoice + 1 / frameRate });
  // drop too-short bursts, then merge gaps shorter than minSilence
  const kept = segs.filter((s) => s.end - s.start >= opts.minSpeech);
  const merged: Array<{ start: number; end: number }> = [];
  for (const s of kept) {
    const last = merged[merged.length - 1];
    if (last && s.start - last.end < opts.minSilence) last.end = s.end;
    else merged.push({ ...s });
  }
  return merged;
}

/** Full pipeline. `offset` shifts results into project time. */
export function detectVoice(pcm16k: Float32Array, opts: VadOptions, offset = 0): VadData {
  const frames = analyzeFrames(pcm16k, opts.sensitivity);
  const frameRate = VAD_SAMPLE_RATE / HOP; // 100 Hz
  const segments = segmentScores(frames.map((f) => f.score), frameRate, opts).map((s) => ({
    start: s.start + offset, end: s.end + offset,
  }));
  // intensity envelope at 50 Hz: score-gated loudness, attack/release smoothed
  const rate = 50;
  const step = frameRate / rate;
  const level: number[] = [];
  let env = 0;
  for (let i = 0; i < frames.length; i += step) {
    const f = frames[Math.floor(i)];
    const loud = clamp((f.snrDb - 3) / 25, 0, 1);
    const target = f.score > 0.5 ? loud : 0;
    env += (target - env) * (target > env ? 0.5 : 0.12);
    level.push(Number(env.toFixed(3)));
  }
  // shift level by offset: pad front if offset > 0 (offset < 0 trims)
  const shift = Math.round(offset * rate);
  const shifted = shift >= 0 ? [...new Array(shift).fill(0), ...level] : level.slice(-shift);
  return { rate, level: shifted, segments };
}

/** Is voice active at project time t? Returns 0/1 and the envelope level. */
export function vadAt(v: VadData | null, t: number): { speaking: boolean; level: number } {
  if (!v) return { speaking: false, level: 0 };
  let speaking = false;
  for (const s of v.segments) { if (t >= s.start && t <= s.end) { speaking = true; break; } if (s.start > t) break; }
  const i = Math.round(t * v.rate);
  return { speaking, level: v.level[i] ?? 0 };
}

/** Re-time VAD results computed in a stream's own media time into project time. */
export function vadToProject(v: VadData, toProject: (m: number) => number, projectDuration: number): VadData {
  const segments = v.segments
    .map((s) => ({ start: toProject(s.start), end: toProject(s.end) }))
    .filter((s) => s.end > 0 && s.start < projectDuration && s.end > s.start)
    .map((s) => ({ start: Math.max(0, s.start), end: Math.min(projectDuration, s.end) }));
  const n = Math.ceil(projectDuration * v.rate) + 1;
  const level: number[] = new Array(n).fill(0);
  // sample the stream envelope at the stream time matching each project sample
  // (toProject is monotonic, so walk both with a moving pointer)
  for (let i = 0; i < v.level.length; i++) {
    const tp = toProject(i / v.rate);
    const k = Math.round(tp * v.rate);
    if (k >= 0 && k < n) level[k] = Math.max(level[k], v.level[i]);
  }
  // fill holes produced by rounding
  for (let i = 1; i < n - 1; i++) if (level[i] === 0 && level[i - 1] > 0 && level[i + 1] > 0) level[i] = (level[i - 1] + level[i + 1]) / 2;
  return { rate: v.rate, level, segments };
}
