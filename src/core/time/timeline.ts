/*
 * Segment timeline model.
 *
 * Derived from Mouse Studio (c) 2026 moego0, MIT License — src/editor.js
 * (segOutDur / outputToSource / sourceToOutputs). Modified for Smoove:
 * pure functions over an explicit segment list, linear speed ramps, and
 * split/trim/move helpers that return new arrays (undo-friendly).
 */
import type { Segment } from '@shared/project';
import { clamp } from '../math/easing';

const EPS = 1e-9;
export const MIN_SEGMENT = 0.05;

function speeds(seg: Segment): [number, number] {
  const a = Math.max(0.05, seg.speed || 1);
  const b = seg.speedEnd !== undefined ? Math.max(0.05, seg.speedEnd) : a;
  return [a, b];
}

/** Output duration of a segment. With a linear ramp a→b: D = 2·span/(a+b). */
export function segOutDur(seg: Segment): number {
  const span = Math.max(0, seg.srcEnd - seg.srcStart);
  const [a, b] = speeds(seg);
  return (2 * span) / (a + b);
}

export function totalOut(segs: readonly Segment[]): number {
  let acc = 0;
  for (const s of segs) acc += segOutDur(s);
  return acc;
}

export function segOutStart(segs: readonly Segment[], index: number): number {
  let acc = 0;
  for (let i = 0; i < index; i++) acc += segOutDur(segs[i]);
  return acc;
}

/** Source offset reached after `tau` seconds of output inside a segment. */
export function localSrcOffset(seg: Segment, tau: number): number {
  const [a, b] = speeds(seg);
  const D = segOutDur(seg);
  if (D <= EPS) return 0;
  const t = clamp(tau, 0, D);
  return a * t + ((b - a) * t * t) / (2 * D);
}

/** Inverse of localSrcOffset: output seconds needed to reach source offset u. */
export function localOutOffset(seg: Segment, u: number): number {
  const [a, b] = speeds(seg);
  const D = segOutDur(seg);
  const span = seg.srcEnd - seg.srcStart;
  const uu = clamp(u, 0, span);
  if (Math.abs(b - a) < 1e-9) return uu / a;
  const k = (b - a) / D; // acceleration
  const disc = Math.max(0, a * a + 2 * k * uu);
  return (-a + Math.sqrt(disc)) / k;
}

/** Instantaneous playback speed at output offset tau inside a segment. */
export function speedAt(seg: Segment, tau: number): number {
  const [a, b] = speeds(seg);
  const D = segOutDur(seg);
  if (D <= EPS) return a;
  return a + ((b - a) * clamp(tau, 0, D)) / D;
}

export interface OutMap { index: number; srcTime: number; local: number; speed: number }

/** Map an output-timeline time to the source time being shown. */
export function outputToSource(segs: readonly Segment[], outT: number): OutMap {
  let acc = 0;
  for (let i = 0; i < segs.length; i++) {
    const d = segOutDur(segs[i]);
    if (outT < acc + d || i === segs.length - 1) {
      const local = clamp(outT - acc, 0, d);
      return {
        index: i,
        srcTime: segs[i].srcStart + localSrcOffset(segs[i], local),
        local,
        speed: speedAt(segs[i], local),
      };
    }
    acc += d;
  }
  return { index: 0, srcTime: 0, local: 0, speed: 1 };
}

/** All output times at which a given source instant is shown (0..n). */
export function sourceToOutputs(segs: readonly Segment[], srcT: number): number[] {
  const out: number[] = [];
  let acc = 0;
  for (const s of segs) {
    if (srcT >= s.srcStart - 1e-6 && srcT <= s.srcEnd + 1e-6) {
      out.push(acc + localOutOffset(s, srcT - s.srcStart));
    }
    acc += segOutDur(s);
  }
  return out;
}

/**
 * Restrict a segment list to the output range [a, b] (partial exports). A ramp
 * keeps the speeds it had at both cut points, so every piece lasts exactly as
 * long as it did in the full timeline.
 */
export function clipToOutput(segs: readonly Segment[], a: number, b: number): Segment[] {
  const out: Segment[] = [];
  let acc = 0;
  for (const s of segs) {
    const d = segOutDur(s);
    const t0 = Math.max(a, acc) - acc;
    const t1 = Math.min(b, acc + d) - acc;
    if (t1 - t0 > EPS) {
      const c: Segment = { ...s, srcStart: s.srcStart + localSrcOffset(s, t0), srcEnd: s.srcStart + localSrcOffset(s, t1) };
      if (s.speedEnd !== undefined) { c.speed = speedAt(s, t0); c.speedEnd = speedAt(s, t1); }
      out.push(c);
    }
    acc += d;
  }
  return out;
}

let idCounter = 0;
export function newSegmentId(): string {
  idCounter += 1;
  return `seg-${Date.now().toString(36)}-${idCounter}`;
}

/** Split the segment under output time `outT`. Ramps are split continuously. */
export function splitAt(segs: readonly Segment[], outT: number): Segment[] {
  const { index, srcTime, local } = outputToSource(segs, outT);
  const seg = segs[index];
  if (!seg) return [...segs];
  if (srcTime <= seg.srcStart + MIN_SEGMENT || srcTime >= seg.srcEnd - MIN_SEGMENT) return [...segs];
  const mid = speedAt(seg, local);
  const left: Segment = { ...seg, srcEnd: srcTime };
  const right: Segment = { ...seg, id: newSegmentId(), srcStart: srcTime };
  if (seg.speedEnd !== undefined) {
    left.speedEnd = mid;
    right.speed = mid;
  }
  const next = [...segs];
  next.splice(index, 1, left, right);
  return next;
}

export function removeSegment(segs: readonly Segment[], index: number): Segment[] {
  if (segs.length <= 1 || index < 0 || index >= segs.length) return [...segs];
  const next = [...segs];
  next.splice(index, 1);
  return next;
}

export function moveSegment(segs: readonly Segment[], from: number, to: number): Segment[] {
  if (from === to || from < 0 || from >= segs.length) return [...segs];
  const next = [...segs];
  const [s] = next.splice(from, 1);
  next.splice(clamp(to, 0, next.length), 0, s);
  return next;
}

/** Trim one edge of a segment to a new source time (bounded by its neighbours' source ranges are not enforced: segments may overlap in source). */
export function trimSegment(
  segs: readonly Segment[], index: number, edge: 'start' | 'end', srcT: number, sourceDuration: number,
): Segment[] {
  const next = segs.map((s) => ({ ...s }));
  const s = next[index];
  if (!s) return next;
  if (edge === 'start') s.srcStart = clamp(srcT, 0, s.srcEnd - MIN_SEGMENT);
  else s.srcEnd = clamp(srcT, s.srcStart + MIN_SEGMENT, sourceDuration);
  return next;
}

export function setSpeed(segs: readonly Segment[], index: number, speed: number, speedEnd?: number): Segment[] {
  const next = segs.map((s) => ({ ...s }));
  const s = next[index];
  if (!s) return next;
  s.speed = clamp(speed, 0.1, 16);
  if (speedEnd === undefined) delete s.speedEnd;
  else s.speedEnd = clamp(speedEnd, 0.1, 16);
  return next;
}
