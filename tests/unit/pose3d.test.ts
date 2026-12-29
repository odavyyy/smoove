import { describe, expect, it } from 'vitest';
import { applyMat, focalLength, invert, planeToCanvas, poseAt, solvePose } from '@core/camera/pose3d';
import type { CameraPath } from '@core/camera/solver';
import { defaultEditState } from '@shared/defaults';
import { normalizeManifest } from '@core/project/manifest';

const g = { cw: 1600, ch: 900, ox: 960, oy: 540, focal: focalLength(0.6, 1920, 1080) };
const cam = { cx: 0.3, cy: 0.6, zoom: 2 };
const style = { ...defaultEditState(1).camera3d, enabled: true, drift: 0 };
const path = (f: (t: number) => [number, number, number], sec = 10): CameraPath => ({ t0: 0, rate: 60, regions: [], values: Array.from({ length: sec * 60 + 1 }, (_, i) => f(i / 60)) });

describe('3D camera', () => {
  it('with no angle is exactly the flat zoom', () => {
    const m = planeToCanvas(g, cam, [0, 0, 0]);
    for (const [u, v] of [[0, 0], [1, 1], [0.3, 0.6], [0.9, 0.1]]) {
      const p = applyMat(m, u, v)!;
      expect(p.x).toBeCloseTo(960 + (u - cam.cx) * 3200, 6);
      expect(p.y).toBeCloseTo(540 + (v - cam.cy) * 1800, 6);
    }
  });
  it('keeps the focus point in place at any angle, and goes back from canvas to screen', () => {
    const m = planeToCanvas(g, cam, [32, -18, 7]);
    const c = applyMat(m, cam.cx, cam.cy)!;
    expect(c.x).toBeCloseTo(960); expect(c.y).toBeCloseTo(540);
    const inv = invert(m);
    for (const [u, v] of [[0.1, 0.4], [0.5, 0.8]]) {
      const p = applyMat(m, u, v)!; const q = applyMat(inv, p.x, p.y)!;
      expect(q.x).toBeCloseTo(u); expect(q.y).toBeCloseTo(v);
    }
  });
  it('positive yaw brings the right side closer', () => {
    const m = planeToCanvas(g, { cx: 0.5, cy: 0.5, zoom: 1 }, [30, 0, 0]);
    const height = (u: number) => applyMat(m, u, 1)!.y - applyMat(m, u, 0)!.y;
    expect(height(1)).toBeGreaterThan(height(0) * 1.2);
  });
  it('points behind the camera have no position', () => {
    expect(applyMat(planeToCanvas({ ...g, focal: 600 }, { cx: 0, cy: 0.5, zoom: 4 }, [60, 0, 0]), 1, 0.5)).toBeNull();
  });
  it('changes the near side when the camera moves elsewhere, once per move', () => {
    const move = path((t) => [t < 5 ? 0.3 : t > 5.5 ? 0.7 : 0.3 + (t - 5) * 0.8, 0.5, 2]);
    const p = solvePose(move, { ...style, changeEvery: 0 }, { x: 1, y: 1 });
    expect(poseAt(p, 4.5)[0]).toBeGreaterThan(5);
    expect(poseAt(p, 7)[0]).toBeLessThan(-5);
    expect(poseAt(p, 9.9)[0]).toBeCloseTo(poseAt(p, 8.5)[0], 1);
  });
  it('fixed angle holds; time alone changes the automatic one', () => {
    const still = path(() => [0.5, 0.5, 2], 20);
    expect(poseAt(solvePose(still, { ...style, mode: 'fixed', yaw: 12, pitch: 3, roll: -2 }, { x: 1, y: 1 }), 15)).toEqual([12, 3, -2]);
    const auto = solvePose(still, { ...style, changeEvery: 6 }, { x: 1, y: 1 });
    expect(Math.sign(poseAt(auto, 4)[0])).not.toBe(Math.sign(poseAt(auto, 11)[0]));
  });
  it('is off in projects made before it existed', () => {
    const m = normalizeManifest({ schema: 1, recording: { screen: { file: 'a.mp4', duration: 3 } }, edit: { zoom: { maxZoom: 3 } } });
    expect(m.edit.camera3d.enabled).toBe(false);
  });
});
