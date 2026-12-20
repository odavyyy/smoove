import { describe, it, expect } from 'vitest';
import { solveFraming, framingAt, coverHeightFraction } from '@core/webcam/framing';
import { defaultEditState } from '@shared/defaults';
import type { FaceSample } from '@shared/project';

const style = () => structuredClone({ faceTracking: defaultEditState(1).webcam.faceTracking, voiceZoom: defaultEditState(1).webcam.voiceZoom });

describe('webcam framing', () => {
  it('cover fraction for circle (1:1) bubble in 16:9 camera', () => {
    expect(coverHeightFraction(16 / 9, 1)).toBe(1);
    expect(coverHeightFraction(1, 2)).toBeCloseTo(0.5);
  });

  it('follows the face and zooms to the framing target, within limits', () => {
    const s = style(); s.faceTracking.enabled = true; s.faceTracking.framing = 0.5; s.faceTracking.maxZoom = 2;
    const face: FaceSample[] = [];
    for (let t = 0; t <= 6; t += 0.1) face.push({ t, x: 0.65, y: 0.45, w: 0.15, h: 0.2, score: 0.9 });
    const p = solveFraming({ duration: 6, webcamAspect: 16 / 9, bubbleAspect: 1, face, vad: null, style: s });
    const f = framingAt(p, 5.5);
    expect(f.zoom).toBeCloseTo(2, 1); // wants 0.5/0.2 = 2.5 → capped at 2
    expect(f.cx).toBeCloseTo(0.65, 1);
  });

  it('is steady inside the dead zone (no jitter)', () => {
    const s = style(); s.faceTracking.enabled = true; s.faceTracking.deadZone = 0.05;
    const face: FaceSample[] = [];
    for (let t = 0; t <= 6; t += 0.1) face.push({ t, x: 0.5 + (Math.round(t * 10) % 2 ? 0.01 : -0.01), y: 0.5, w: 0.2, h: 0.3, score: 0.9 });
    const p = solveFraming({ duration: 6, webcamAspect: 16 / 9, bubbleAspect: 1, face, vad: null, style: s });
    const xs = [4, 4.5, 5, 5.5].map((t) => framingAt(p, t).cx);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(0.002);
  });

  it('voice zoom pushes in while speaking and returns after', () => {
    const s = style(); s.voiceZoom.enabled = true; s.voiceZoom.zoom = 1.3; s.voiceZoom.growBubble = 0.2;
    const vad = { rate: 50, level: new Array(400).fill(0.5), segments: [{ start: 2, end: 4 }] };
    const p = solveFraming({ duration: 8, webcamAspect: 16 / 9, bubbleAspect: 1, face: [], vad, style: s });
    expect(framingAt(p, 1.5).zoom).toBeCloseTo(1, 2);
    expect(framingAt(p, 3.8).zoom).toBeGreaterThan(1.25);
    expect(framingAt(p, 3.8).bubbleScale).toBeGreaterThan(1.15);
    expect(framingAt(p, 7.5).zoom).toBeLessThan(1.02);
  });
});
