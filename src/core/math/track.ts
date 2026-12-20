/** Uniformly sampled scalar/vector tracks with linear interpolation lookup. */
export interface SampledTrack<T extends readonly number[]> {
  t0: number;
  rate: number; // samples per second
  values: T[];
}

export function sampleAt<T extends readonly number[]>(track: SampledTrack<T>, t: number): number[] {
  const n = track.values.length;
  if (n === 0) return [];
  const f = (t - track.t0) * track.rate;
  if (f <= 0) return [...track.values[0]];
  if (f >= n - 1) return [...track.values[n - 1]];
  const i = Math.floor(f);
  const k = f - i;
  const a = track.values[i];
  const b = track.values[i + 1];
  return a.map((av, j) => av + (b[j] - av) * k);
}

/** Binary search: index of the last element with key <= t (or -1). */
export function lastIndexAtOrBefore<T>(arr: readonly T[], t: number, key: (e: T) => number): number {
  let lo = 0;
  let hi = arr.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (key(arr[mid]) <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}
