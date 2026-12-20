import { describe, it, expect } from 'vitest';
import { detectVoice, toMono16k, VAD_SAMPLE_RATE } from '@core/audio/vad';

const SR = VAD_SAMPLE_RATE;
// deterministic PRNG so the test is stable
function rng(seed: number) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 - 0.5; }; }

function noise(sec: number, amp: number, seed = 1): Float32Array {
  const r = rng(seed); const a = new Float32Array(Math.round(sec * SR));
  for (let i = 0; i < a.length; i++) a[i] = r() * 2 * amp;
  return a;
}
/** Voice-like: glottal-ish harmonic series with vibrato + syllable envelope. */
function addVoice(buf: Float32Array, start: number, end: number, amp: number): void {
  let phase = 0;
  for (let i = Math.round(start * SR); i < Math.min(buf.length, Math.round(end * SR)); i++) {
    const t = i / SR;
    const f0 = 140 + 25 * Math.sin(2 * Math.PI * 0.7 * t);
    phase += (2 * Math.PI * f0) / SR;
    let s = 0;
    for (let h = 1; h <= 20; h++) {
      const f = f0 * h; if (f > 3800) break;
      const formant = Math.exp(-((f - 700) ** 2) / (2 * 300 ** 2)) + 0.6 * Math.exp(-((f - 1800) ** 2) / (2 * 400 ** 2)) + 0.15;
      s += (formant / h ** 0.6) * Math.sin(h * phase);
    }
    const syl = 0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t) ** 2;
    buf[i] += amp * 0.25 * s * syl;
  }
}
const opts = { sensitivity: 0.5, minSpeech: 0.25, minSilence: 0.5 };

describe('VAD', () => {
  it('detects speech-like audio over background noise with accurate boundaries', () => {
    const b = noise(8, 0.01);
    addVoice(b, 2, 5, 0.3);
    const v = detectVoice(b, opts);
    expect(v.segments.length).toBe(1);
    expect(v.segments[0].start).toBeGreaterThan(1.8);
    expect(v.segments[0].start).toBeLessThan(2.3);
    expect(v.segments[0].end).toBeGreaterThan(4.7);
    expect(v.segments[0].end).toBeLessThan(5.4);
  });

  it('ignores steady noise, even when it is loud', () => {
    expect(detectVoice(noise(6, 0.2), opts).segments).toEqual([]);
  });

  it('ignores steady hum (fan/electrical) present from the start', () => {
    const b = noise(6, 0.005);
    for (let i = 0; i < b.length; i++) b[i] += 0.15 * Math.sin((2 * Math.PI * 120 * i) / SR) + 0.05 * Math.sin((2 * Math.PI * 240 * i) / SR);
    expect(detectVoice(b, opts).segments).toEqual([]);
  });

  it('ignores keyboard-like transients', () => {
    const b = noise(6, 0.005, 3);
    const r = rng(7);
    for (let k = 0.5; k < 5.5; k += 0.17) {
      const s = Math.round(k * SR);
      for (let i = 0; i < 80; i++) b[s + i] += r() * 1.2 * Math.exp(-i / 15);
    }
    expect(detectVoice(b, opts).segments).toEqual([]);
  });

  it('merges short pauses and drops tiny blips', () => {
    const b = noise(8, 0.01);
    addVoice(b, 1, 2.5, 0.3);
    addVoice(b, 2.8, 4, 0.3);    // 0.3 s gap < minSilence → merged
    addVoice(b, 6, 6.1, 0.3);    // 100 ms blip < minSpeech → dropped
    const v = detectVoice(b, opts);
    expect(v.segments.length).toBe(1);
    expect(v.segments[0].end).toBeGreaterThan(3.7);
  });

  it('intensity envelope rises while speaking and applies offset', () => {
    const b = noise(6, 0.01);
    addVoice(b, 2, 4, 0.3);
    const v = detectVoice(b, opts, 1);
    expect(v.segments[0].start).toBeGreaterThan(2.8);
    const at = (t: number) => v.level[Math.round(t * v.rate)];
    expect(at(4)).toBeGreaterThan(0.2);
    expect(at(1.5)).toBeLessThan(0.05);
  });

  it('downmixes and resamples 48k stereo', () => {
    const n = 48000;
    const l = new Float32Array(n).fill(0.5); const r = new Float32Array(n).fill(-0.5);
    const m = toMono16k([l, r], 48000);
    expect(m.length).toBe(16000);
    expect(Math.abs(m[100])).toBeLessThan(1e-6);
  });
});
