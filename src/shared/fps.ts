/** Frame rates the user can type, for recording and export. */
export const MIN_FPS = 1;
export const MAX_FPS = 240;

export function clampFps(v: unknown, fallback = 60): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(MAX_FPS, Math.max(MIN_FPS, n)) : fallback;
}
