import { describe, it, expect } from 'vitest';
import { solveCamera, cameraAt, clampCenter, keyframeWeight, type SolverInput } from '@core/camera/solver';
import { defaultEditState } from '@shared/defaults';
import type { CursorSample, ZoomSettings } from '@shared/project';

const W = 1920, H = 1080;
function settings(patch: (s: ZoomSettings) => void = () => {}): ZoomSettings {
  const s = structuredClone(defaultEditState(10).zoom);
  s.motion.enabled = false; s.click.enabled = false; s.idle.enabled = false;
  patch(s);
  return s;
}
/** cursor jitters in a small area around (x,y) between t0..t1 */
function work(t0: number, t1: number, x: number, y: number, r = 40): CursorSample[] {
  const out: CursorSample[] = [];
  for (let t = t0; t <= t1; t += 1 / 60) out.push({ t, x: x + Math.sin(t * 9) * r, y: y + Math.cos(t * 7) * r });
  return out;
}
const input = (s: ZoomSettings, cursor: CursorSample[], extra: Partial<SolverInput> = {}): SolverInput =>
  ({ duration: 10, width: W, height: H, cursor, clicks: [], settings: s, ...extra });

describe('camera solver', () => {
  it('is neutral with every mode off', () => {
    const p = solveCamera(input(settings(), work(0, 10, 300, 300)));
    for (const t of [0, 3, 9]) expect(cameraAt(p, t).zoom).toBeCloseTo(1, 3);
  });

  it('motion mode zooms into a tight working area and centers it', () => {
    const p = solveCamera(input(settings((s) => { s.motion.enabled = true; }), work(0, 10, 400, 300)));
    const f = cameraAt(p, 6);
    expect(f.zoom).toBeGreaterThan(1.6);
    // center near the work area (clamped to keep the viewport inside the frame)
    expect(f.cx * W).toBeLessThan(700);
    expect(f.cy * H).toBeLessThan(500);
  });

  it('motion mode zooms out after activity spreads (holdAfter)', () => {
    const wide: CursorSample[] = [];
    for (let t = 5; t <= 10; t += 1 / 60) wide.push({ t, x: 960 + Math.sin(t * 3) * 900, y: 540 + Math.cos(t * 2) * 500 });
    const p = solveCamera(input(settings((s) => { s.motion.enabled = true; }), [...work(0, 5, 400, 300), ...wide]));
    expect(cameraAt(p, 4.5).zoom).toBeGreaterThan(1.5);
    expect(cameraAt(p, 9.5).zoom).toBeLessThan(1.15);
  });

  it('click zoom engages around the click (with lookahead lead) and releases after hold', () => {
    const s = settings((z) => { z.click.enabled = true; z.click.left = { enabled: true, zoom: 2, hold: 1 }; z.click.double.enabled = false; });
    const p = solveCamera(input(s, work(0, 10, 960, 540, 2), { clicks: [{ t: 3, x: 1500, y: 800, button: 'left', dur: 0.1 }] }));
    expect(cameraAt(p, 2).zoom).toBeCloseTo(1, 2);
    expect(cameraAt(p, 3.9).zoom).toBeGreaterThan(1.7);
    expect(cameraAt(p, 3.9).cx).toBeGreaterThan(0.6);
    expect(cameraAt(p, 8).zoom).toBeLessThan(1.05);
    expect(p.regions.some((r) => r.source === 'click')).toBe(true);
  });

  it('right clicks are ignored when their rule is disabled (independent per button)', () => {
    const s = settings((z) => { z.click.enabled = true; z.click.right.enabled = false; });
    const p = solveCamera(input(s, [], { clicks: [{ t: 3, x: 1500, y: 800, button: 'right', dur: 0.1 }] }));
    expect(cameraAt(p, 3.8).zoom).toBeCloseTo(1, 3);
  });

  it('idle zoomIn engages after the idle delay at the cursor', () => {
    const still: CursorSample[] = [{ t: 0, x: 200, y: 200 }, { t: 1, x: 1700, y: 900 }];
    const s = settings((z) => { z.idle = { enabled: true, after: 2, action: 'zoomIn', zoom: 2 }; });
    const p = solveCamera(input(s, still));
    expect(cameraAt(p, 2.5).zoom).toBeLessThan(1.1);
    expect(cameraAt(p, 7).zoom).toBeGreaterThan(1.8);
    expect(cameraAt(p, 7).cx).toBeGreaterThan(0.7);
  });

  it('manual keyframes override auto modes and use their easing', () => {
    const s = settings((z) => {
      z.enabled = false; // auto off, manual still applies
      z.manual = [{ id: 'k', t: 4, duration: 2, x: 0.25, y: 0.25, zoom: 3, easing: 'linear', transitionIn: 1, transitionOut: 1 }];
    });
    const p = solveCamera(input(s, []));
    expect(cameraAt(p, 2).zoom).toBeCloseTo(1, 3);
    expect(cameraAt(p, 5).zoom).toBeCloseTo(3, 2);
    expect(cameraAt(p, 3.5).zoom).toBeGreaterThan(1.2); // mid transition (log-lerp)
    expect(cameraAt(p, 3.5).zoom).toBeLessThan(3);
    expect(keyframeWeight(s.manual[0], 3.5)).toBeCloseTo(0.5);
  });

  it('is deterministic (same input → same path)', () => {
    const s = settings((z) => { z.motion.enabled = true; z.click.enabled = true; });
    const a = solveCamera(input(s, work(0, 10, 500, 500), { clicks: [{ t: 2, x: 10, y: 10, button: 'left', dur: 0 }] }));
    const b = solveCamera(input(s, work(0, 10, 500, 500), { clicks: [{ t: 2, x: 10, y: 10, button: 'left', dur: 0 }] }));
    expect(a.values).toEqual(b.values);
  });

  it('clamp keeps viewport inside the frame; free does not', () => {
    expect(clampCenter(0, 2, 'clamp')).toBeCloseTo(0.25);
    expect(clampCenter(0, 2, 'free')).toBe(0);
    const e = clampCenter(0, 2, 'elastic');
    expect(e).toBeLessThan(0.25);
    expect(e).toBeGreaterThan(0.2);
  });

  it('never leaves the frame in clamp mode', () => {
    const s = settings((z) => { z.click.enabled = true; z.click.left = { enabled: true, zoom: 3, hold: 2 }; });
    const p = solveCamera(input(s, [], { clicks: [{ t: 1, x: 0, y: 0, button: 'left', dur: 0 }] }));
    for (const [cx, cy, z] of p.values) {
      expect(cx - 0.5 / z).toBeGreaterThanOrEqual(-1e-9);
      expect(cy - 0.5 / z).toBeGreaterThanOrEqual(-1e-9);
    }
  });
});

describe('camera filling another format (16:9 screen in a 9:16 frame)', () => {
  const view = { x: 81 / 256, y: 1 };
  const travel: CursorSample[] = [];
  for (let t = 0; t <= 10; t += 1 / 60) travel.push({ t, x: W * (0.5 + 0.45 * Math.sin(t * 0.9)), y: H * (0.5 + 0.4 * Math.cos(t)) });

  it('keeps the cursor in view and never shows past the edges', () => {
    for (const on of [false, true]) {
      const s = settings((x) => { x.motion.enabled = on; x.motion.zoom = 1.3; });
      const p = solveCamera(input(s, travel, { view }));
      let seen = 0;
      for (const c of travel) {
        const f = cameraAt(p, c.t);
        const half = view.x / 2 / f.zoom;
        expect(f.cx - half).toBeGreaterThan(-1e-6); expect(f.cx + half).toBeLessThan(1 + 1e-6);
        if (Math.abs(c.x / W - f.cx) <= half) seen++;
      }
      expect(seen / travel.length).toBeGreaterThan(0.97);
    }
  });
  it('stays still for small movements and opens where the cursor is', () => {
    const p = solveCamera(input(settings(), work(0, 10, 1500, 500, 30), { view }));
    expect(Math.abs(cameraAt(p, 0).cx - 1500 / W)).toBeLessThan(view.x / 2);
    const xs = [2, 4, 6, 8, 10].map((t) => cameraAt(p, t).cx);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(0.002);
  });
  it('does not change anything when the whole screen is visible', () => {
    const s = settings((x) => { x.motion.enabled = true; });
    expect(solveCamera(input(s, travel, { view: { x: 1, y: 1 } })).values).toEqual(solveCamera(input(s, travel)).values);
  });
});
