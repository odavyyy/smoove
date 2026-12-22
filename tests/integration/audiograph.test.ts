/** The audio graph run by the bundled FFmpeg: things only the real parser and filters can show. */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildAudioGraph, type MixInput } from '@core/audio/mixgraph';
import { localOutOffset, totalOut } from '@core/time/timeline';
import type { ScreenStream, Segment } from '@shared/project';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const FF: string = process.env.SMOOVE_FFMPEG || require('ffmpeg-static');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-graph-'));
const RATE = 8000;
const track = { enabled: true, volume: 1, fadeIn: 0, fadeOut: 0 };
const screenOf = (d: number) => ({ file: '', intervals: [{ epochStart: 0, epochEnd: d * 1000, mediaStart: 0 }], width: 2, height: 2, fps: 30, duration: d, backend: 'imported', encoder: '', region: { x: 0, y: 0, w: 2, h: 2 }, sourceLabel: '' }) as ScreenStream;

function wav(name: string, expr: string, d: number): string {
  const f = path.join(dir, name);
  execFileSync(FF, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='${expr}':s=48000:d=${d}`, f]);
  return f;
}
/** Runs the graph and returns mono samples at RATE. */
function render(m: MixInput, inputs: string[]): Float32Array {
  const g = buildAudioGraph(m)!;
  const file = path.join(dir, `g${Math.random()}.txt`);
  fs.writeFileSync(file, g.filter);
  // input 0 is the video in a real export
  const b = execFileSync(FF, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=d=0.1', ...inputs.flatMap((i) => ['-i', i]), '-filter_complex_script', file, '-map', g.outLabel, '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}
const rms = (x: Float32Array, a: number, b: number) => { let s = 0; const i0 = Math.round(a * RATE); const i1 = Math.round(b * RATE); for (let i = i0; i < i1; i++) s += x[i] ** 2; return Math.sqrt(s / (i1 - i0)); };

describe('audio graph on FFmpeg', () => {
  it('ducks music under 300 speech ranges and joins 300 cuts', () => {
    const mic = wav('long.wav', '0.2*sin(2*PI*300*t)', 620);
    const segments: Segment[] = Array.from({ length: 300 }, (_, i) => ({ id: `${i}`, srcStart: i * 2, srcEnd: i * 2 + 1, speed: 1 }));
    const speechOut = segments.map((_, i) => ({ start: i + 0.4, end: i + 0.6 }));
    const x = render({ screen: screenOf(620), segments, sampleRate: 48000, speechOut,
      streams: [{ inputIndex: 1, stream: screenOf(620), settings: track, label: 'mic' }],
      music: { inputIndex: 2, settings: { ...track, offset: 0, loop: true, duckOnVoice: 1 } } }, [mic, wav('m.wav', '0.2*sin(2*PI*900*t)', 7)]);
    expect(x.length / RATE).toBeCloseTo(300, 1);
    expect(rms(x, 250.45, 250.55)).toBeLessThan(rms(x, 250.05, 250.15) * 0.8);
  }, 120000);

  it('a speed ramp keeps sounds next to the picture', () => {
    // a 40 ms beep every second
    const mic = wav('beeps.wav', '0.8*sin(2*PI*1000*t)*lt(mod(t,1),0.04)', 12);
    for (const seg of [{ id: 'r', srcStart: 0, srcEnd: 12, speed: 1, speedEnd: 4 }, { id: 'r', srcStart: 0, srcEnd: 6, speed: 2, speedEnd: 0.25 }, { id: 'r', srcStart: 1, srcEnd: 9, speed: 3, speedEnd: 1 }] as Segment[]) {
      const x = render({ screen: screenOf(12), segments: [seg], sampleRate: 48000, streams: [{ inputIndex: 1, stream: screenOf(12), settings: track, label: 'mic' }] }, [mic]);
      expect(x.length / RATE).toBeCloseTo(totalOut([seg]), 1);
      for (let s = 1; s < seg.srcEnd - 1; s++) {
        // the start of the loud sample run closest to where the picture shows it
        const want = localOutOffset(seg, s);
        let err = Infinity;
        let last = -Infinity;
        for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > 0.2) { if (i - last > 0.05 * RATE) err = Math.min(err, Math.abs(i / RATE - want)); last = i; }
        expect(err, `${seg.speed}→${seg.speedEnd}, beep ${s}`).toBeLessThan(0.04);
      }
    }
  }, 60000);

  it('a segment shown twice and a reordered one are read correctly', () => {
    // the level tells which second of the recording is playing
    const mic = wav('steps.wav', '0.1*(1+floor(t))*sin(2*PI*400*t)', 6);
    const segments: Segment[] = [{ id: 'a', srcStart: 4, srcEnd: 5, speed: 1 }, { id: 'b', srcStart: 1, srcEnd: 3, speed: 1 }, { id: 'c', srcStart: 2, srcEnd: 3, speed: 1 }];
    const x = render({ screen: screenOf(6), segments, sampleRate: 48000, streams: [{ inputIndex: 1, stream: screenOf(6), settings: track, label: 'mic' }] }, [mic]);
    [5, 2, 3, 3].forEach((lvl, s) => expect(rms(x, s + 0.2, s + 0.8) * Math.SQRT2, `second ${s}`).toBeCloseTo(lvl / 10, 1));
  });

  it('looped music never brings back the skipped intro, also in a partial export', () => {
    // 2 s intro at 0.6, then 3 s at 0.1
    const mus = wav('intro.wav', 'if(lt(t,2),0.6,0.1)*sin(2*PI*500*t)', 5);
    for (const skip of [0, 4]) {
      const x = render({ screen: screenOf(12), segments: [{ id: 'a', srcStart: 0, srcEnd: 12, speed: 1 }], sampleRate: 48000, streams: [], music: { inputIndex: 1, skip, settings: { ...track, offset: 2, loop: true, duckOnVoice: 0 } } }, [mus]);
      for (let t = 0; t < 11; t += 0.5) { const e = rms(x, t, t + 0.4); expect(e).toBeGreaterThan(0.03); expect(e).toBeLessThan(0.12); }
    }
  });
});
