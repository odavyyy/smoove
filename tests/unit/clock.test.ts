import { describe, it, expect } from 'vitest';
import { epochToMedia, mediaToEpoch, intervalsFromMarks, projectToStream } from '@core/time/clock';

describe('clock', () => {
  const iv = intervalsFromMarks([{ start: 1000, end: 3000 }, { start: 5000, end: 6000 }]); // 2 s, pause 2 s, 1 s
  it('builds cumulative media offsets', () => {
    expect(iv.map((i) => i.mediaStart)).toEqual([0, 2]);
  });
  it('epoch → media through a pause', () => {
    expect(epochToMedia(iv, 2000)).toBeCloseTo(1);
    expect(epochToMedia(iv, 4000)).toBeCloseTo(2); // paused: clamps
    expect(epochToMedia(iv, 5500)).toBeCloseTo(2.5);
    expect(epochToMedia(iv, 500)).toBeNull();
  });
  it('media → epoch round-trips', () => {
    for (const m of [0, 0.5, 1.99, 2.4, 2.9]) expect(epochToMedia(iv, mediaToEpoch(iv, m))).toBeCloseTo(m, 6);
  });
  it('aligns a stream that started later (offset) and applies manual nudge', () => {
    const screen = { file: '', intervals: intervalsFromMarks([{ start: 1000, end: 11000 }]) };
    const cam = { file: '', intervals: intervalsFromMarks([{ start: 1250, end: 11000 }]), offset: 0.05 };
    expect(projectToStream(screen, cam, 1)).toBeCloseTo(0.75 + 0.05);
  });
});
