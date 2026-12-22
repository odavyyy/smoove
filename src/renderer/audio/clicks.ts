/*
 * Mouse-click sounds: two synthesized (Suave, Pop) and three from samples.
 *
 * Derived from Mouse Studio (c) 2026 moego0, MIT License — src/audio.js
 * (CLICK_PRESETS, clickTransient: band-passed noise burst + short body tone,
 * press + release transients, WAV encoder). Modified for Smoove: renders a
 * stand-alone click track on the output timeline that FFmpeg mixes, separate
 * left/right timbre. The sampled sounds are in samples.ts.
 */
import type { ClickSoundPreset, MouseButton } from '@shared/project';
import { loadSample, type SampleId } from './samples';

interface P { freq: number; decay: number; tone: number; noise: number; band: number; q: number; up: number; gain: number }
const SYNTH: Partial<Record<ClickSoundPreset, P>> = {
  soft:       { freq: 420, decay: 0.028, tone: 0.28, noise: 0.6, band: 2600, q: 0.9, up: 0.9, gain: 0.5 },
  pop:        { freq: 240, decay: 0.070, tone: 0.85, noise: 0.12, band: 1400, q: 1.2, up: 0.0, gain: 0.55 },
};

/** Sample hits of one click: delay (s), gain and pitch of each. */
const SAMPLED: Partial<Record<ClickSoundPreset, Array<{ id: SampleId; at: number; gain: number; rate: number }>>> = {
  mouse: [{ id: 'mouse', at: 0, gain: 1, rate: 1 }],          // press + release are in the sample
  mouseSoft: [{ id: 'mouseSoft', at: 0, gain: 0.7, rate: 1 }],
  trackpad: [{ id: 'button', at: 0, gain: 1, rate: 0.85 }, { id: 'button', at: 0.085, gain: 0.4, rate: 1.05 }],
};

/** Decode what a preset needs; scheduleClick is synchronous after this. */
async function prepare(preset: ClickSoundPreset): Promise<Map<SampleId, AudioBuffer>> {
  const m = new Map<SampleId, AudioBuffer>();
  for (const x of SAMPLED[preset] ?? []) m.set(x.id, await loadSample(x.id));
  return m;
}

// deterministic noise so exports are reproducible
function noiseBuffer(ctx: BaseAudioContext, n: number, seed: number): AudioBuffer {
  const b = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = b.getChannelData(0);
  let s = seed >>> 0;
  for (let i = 0; i < n; i++) { s = (s * 1664525 + 1013904223) >>> 0; d[i] = ((s / 4294967296) * 2 - 1) * (1 - i / n); }
  return b;
}

function transient(ctx: BaseAudioContext, dest: AudioNode, at: number, p: P, amp: number, seed: number): void {
  const env = ctx.createGain();
  env.gain.setValueAtTime(0, at);
  env.gain.linearRampToValueAtTime(p.gain * amp, at + 0.0015);
  env.gain.exponentialRampToValueAtTime(0.0008, at + p.decay);
  env.gain.setValueAtTime(0, at + p.decay + 0.005);
  env.connect(dest);
  if (p.noise > 0) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx, Math.ceil((p.decay + 0.01) * ctx.sampleRate), seed);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = p.band; bp.Q.value = p.q;
    const g = ctx.createGain(); g.gain.value = p.noise;
    src.connect(bp); bp.connect(g); g.connect(env);
    src.start(at); src.stop(at + p.decay + 0.01);
  }
  if (p.tone > 0) {
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(p.freq, at);
    o.frequency.exponentialRampToValueAtTime(Math.max(80, p.freq * 0.6), at + p.decay);
    const g = ctx.createGain(); g.gain.value = p.tone;
    o.connect(g); g.connect(env);
    o.start(at); o.stop(at + p.decay + 0.01);
  }
}

function scheduleClick(ctx: BaseAudioContext, dest: AudioNode, at: number, preset: ClickSoundPreset, button: MouseButton, samples: Map<SampleId, AudioBuffer>, seed = 1): void {
  const hits = SAMPLED[preset];
  if (hits) {
    // tiny pitch change per click (repeatable), so a run of clicks doesn't sound like one copy pasted
    const vary = 1 + (((seed * 7) % 5) - 2) * 0.012;
    for (const x of hits) {
      const src = ctx.createBufferSource();
      src.buffer = samples.get(x.id)!;
      src.playbackRate.value = x.rate * vary * (button === 'left' ? 1 : 0.88);
      const g = ctx.createGain(); g.gain.value = x.gain;
      src.connect(g); g.connect(dest);
      src.start(at + x.at);
    }
    return;
  }
  const base = SYNTH[preset] ?? SYNTH.soft!;
  // right/middle clicks sound a touch lower so they're distinguishable
  const p = button === 'left' ? base : { ...base, freq: base.freq * 0.8, band: base.band * 0.85 };
  transient(ctx, dest, at, p, 1, seed);
  if (p.up > 0) transient(ctx, dest, at + 0.035, p, 0.55 * p.up, seed + 7);
}

/** Render all clicks (already in OUTPUT time) into a stereo AudioBuffer. */
export async function renderClickTrack(events: Array<{ t: number; button: MouseButton }>, total: number, preset: ClickSoundPreset, sampleRate = 48000): Promise<AudioBuffer | null> {
  if (!events.length || !(total > 0)) return null;
  const ctx = new OfflineAudioContext(2, Math.ceil((total + 0.2) * sampleRate), sampleRate);
  const samples = await prepare(preset);
  events.forEach((e, i) => { if (e.t >= 0 && e.t < total) scheduleClick(ctx, ctx.destination, e.t, preset, e.button, samples, i + 1); });
  return ctx.startRendering();
}

export function encodeWav(buf: AudioBuffer): ArrayBuffer {
  const ch = buf.numberOfChannels; const n = buf.length; const sr = buf.sampleRate;
  const out = new ArrayBuffer(44 + n * ch * 2);
  const v = new DataView(out);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * ch * 2, true);
  const chans = Array.from({ length: ch }, (_, i) => buf.getChannelData(i));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const s = Math.max(-1, Math.min(1, chans[c][i])); v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2; }
  return out;
}

let live: AudioContext | null = null;
/** Play one click now (editor preview + "test" button). */
export function playClickNow(preset: ClickSoundPreset, volume: number, button: MouseButton = 'left'): void {
  live ??= new AudioContext();
  if (live.state === 'suspended') void live.resume();
  const g = live.createGain();
  g.gain.value = volume;
  g.connect(live.destination);
  const ctx = live;
  void prepare(preset).then((samples) => scheduleClick(ctx, g, ctx.currentTime + 0.005, preset, button, samples, Math.floor(Math.random() * 1e6)))
    .catch((e) => console.error('click sound failed', e));
}
