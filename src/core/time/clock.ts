/**
 * Map between wall-clock epoch (ms) and per-stream media time (s) using the
 * stream's list of active intervals. Project time == screen media time.
 */
import type { StreamInterval, CapturedStream } from '@shared/project';

/** Epoch → media seconds. Times inside a pause clamp to the pause point. Returns null before the first interval. */
export function epochToMedia(intervals: readonly StreamInterval[], epoch: number): number | null {
  if (!intervals.length) return null;
  if (epoch < intervals[0].epochStart) return null;
  for (let i = 0; i < intervals.length; i++) {
    const iv = intervals[i];
    if (epoch <= iv.epochEnd) {
      if (epoch >= iv.epochStart) return iv.mediaStart + (epoch - iv.epochStart) / 1000;
      // in the gap before this interval → the previous interval's end
      const p = intervals[i - 1];
      return p.mediaStart + (p.epochEnd - p.epochStart) / 1000;
    }
  }
  const last = intervals[intervals.length - 1];
  return last.mediaStart + (epoch - last.epochStart) / 1000; // extrapolate past the end
}

/** Media seconds → epoch (ms). Extrapolates before/after the covered range. */
export function mediaToEpoch(intervals: readonly StreamInterval[], media: number): number {
  if (!intervals.length) return media * 1000;
  for (const iv of intervals) {
    const len = (iv.epochEnd - iv.epochStart) / 1000;
    if (media <= iv.mediaStart + len) return iv.epochStart + (media - iv.mediaStart) * 1000;
  }
  const last = intervals[intervals.length - 1];
  return last.epochStart + (media - last.mediaStart) * 1000;
}

/** Project (screen) time → another stream's media time, including its manual offset. */
export function projectToStream(screen: CapturedStream, other: CapturedStream, t: number): number {
  const epoch = mediaToEpoch(screen.intervals, t);
  const m = epochToMedia(other.intervals, epoch);
  const base = m === null ? (epoch - (other.intervals[0]?.epochStart ?? epoch)) / 1000 : m;
  return base + (other.offset ?? 0);
}

/** Build intervals for a stream from (start, pause, resume, stop) epochs. */
export function intervalsFromMarks(marks: ReadonlyArray<{ start: number; end: number }>): StreamInterval[] {
  const out: StreamInterval[] = [];
  let media = 0;
  for (const m of marks) {
    if (!(m.end > m.start)) continue;
    out.push({ epochStart: m.start, epochEnd: m.end, mediaStart: media });
    media += (m.end - m.start) / 1000;
  }
  return out;
}

/** Inverse of projectToStream: a stream's media time → project (screen) time. */
export function streamToProject(screen: CapturedStream, other: CapturedStream, m: number): number {
  const epoch = mediaToEpoch(other.intervals, m - (other.offset ?? 0));
  const p = epochToMedia(screen.intervals, epoch);
  return p === null ? (epoch - (screen.intervals[0]?.epochStart ?? epoch)) / 1000 : p;
}
