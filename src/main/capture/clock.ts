/** High-resolution wall clock (ms since epoch) shared by all processes. */
export function nowEpoch(): number {
  return performance.timeOrigin + performance.now();
}
