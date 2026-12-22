import { describe, it, expect } from 'vitest';
import { atempoChain, buildAudioGraph, duckExpression, speechToOutput } from '@core/audio/mixgraph';
import { intervalsFromMarks } from '@core/time/clock';
import type { ScreenStream } from '@shared/project';

const screen = { file: '', intervals: intervalsFromMarks([{ start: 0, end: 10000 }]), width: 1920, height: 1080, fps: 60, duration: 10, backend: 'ddagrab', encoder: 'x', region: { x: 0, y: 0, w: 1, h: 1 }, sourceLabel: '' } as ScreenStream;
const track = { enabled: true, volume: 1, fadeIn: 0, fadeOut: 0 };

describe('audio mix graph', () => {
  it('atempo chains for extreme speeds', () => {
    expect(atempoChain(1)).toEqual([]);
    expect(atempoChain(2)).toEqual(['atempo=2']);
    expect(atempoChain(0.25)).toEqual(['atempo=0.5', 'atempo=0.5']);
  });

  it('cuts each segment from the stream at its clock-mapped offset with exact durations', () => {
    // mic started 0.5 s after the screen
    const mic = { file: '', intervals: intervalsFromMarks([{ start: 500, end: 10000 }]) };
    const g = buildAudioGraph({
      screen, sampleRate: 48000,
      segments: [{ id: 'a', srcStart: 0, srcEnd: 4, speed: 1 }, { id: 'b', srcStart: 6, srcEnd: 10, speed: 2 }],
      streams: [{ inputIndex: 1, stream: mic, settings: { ...track, fadeOut: 1 }, label: 'mic' }],
    })!;
    expect(g.filter).toContain("[1:a]asegment=timestamps='3.5|5.5|9.5'"); // one pass over the recording for all cuts
    expect(g.filter).toContain('[s0a1]anullsink');                 // the removed part
    expect(g.filter).toContain('adelay=500:all=1');               // leading silence before mic started

    expect(g.filter).toContain('atempo=2');
    expect(g.filter).toContain('apad=whole_dur=2,atrim=duration=2'); // 4 s at 2x
    expect(g.filter).toContain('concat=n=2:v=0:a=1');
    expect(g.filter).toContain('afade=t=out:st=5:d=1');           // total 6 s
    expect(g.outLabel).toBe('[aout]');
  });

  it('skips disabled tracks and returns null when nothing is audible', () => {
    expect(buildAudioGraph({ screen, sampleRate: 48000, segments: [{ id: 'a', srcStart: 0, srcEnd: 1, speed: 1 }], streams: [{ inputIndex: 1, stream: screen, settings: { ...track, enabled: false }, label: 'x' }] })).toBeNull();
  });

  it('music: offset, loop length, ducking under speech, plus clicks', () => {
    const g = buildAudioGraph({
      screen, sampleRate: 48000, segments: [{ id: 'a', srcStart: 0, srcEnd: 10, speed: 1 }], streams: [],
      music: { inputIndex: 2, settings: { ...track, volume: 0.4, offset: 3, loop: true, duckOnVoice: 0.6 } },
      clicks: { inputIndex: 3, volume: 0.5 },
      speechOut: [{ start: 2, end: 4 }],
    })!;
    expect(g.filter).toContain('[2:a]');
    expect(g.filter).toContain('atrim=start=3');
    expect(g.filter).toContain("volume='1-0.6*");
    expect(g.filter).toContain('amix=inputs=2:normalize=0');
  });

  it('duck expression dips between ranges', () => {
    const e = duckExpression([{ start: 1, end: 2 }], 0.3).replace(/\\,/g, ',');
    const evalAt = (t: number) => {
      const clip = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
      // eslint-disable-next-line no-new-func
      return new Function('t', 'clip', 'min', 'max', `return ${e}`)(t, clip, Math.min, Math.max);
    };
    expect(evalAt(0)).toBeCloseTo(1);
    expect(evalAt(1.5)).toBeCloseTo(0.3);
    expect(evalAt(3)).toBeCloseTo(1);
  });

  it('maps speech into output time through cuts and speed', () => {
    const out = speechToOutput([{ id: 'a', srcStart: 0, srcEnd: 4, speed: 1 }, { id: 'b', srcStart: 6, srcEnd: 10, speed: 2 }], [{ start: 3, end: 7 }]);
    expect(out).toEqual([{ start: 3, end: 4 }, { start: 4, end: 4.5 }]);
  });
});
