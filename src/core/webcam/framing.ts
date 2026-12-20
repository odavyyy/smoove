/**
 * Webcam framing path: face tracking + voice-driven zoom → a smoothed crop of
 * the webcam frame over project time. Computed offline from the face track
 * (MediaPipe output) and VAD data, with fixed-step springs.
 *
 * Coordinates: cx/cy are normalized in the webcam *source* frame; zoom is
 * relative to the cover-fit crop of the bubble (1 = plain cover fit).
 */
import type { FaceSample, VadData, WebcamStyle } from '@shared/project';
import { clamp } from '../math/easing';
import { springStep, type SpringState } from '../math/spring';
import { sampleAt, type SampledTrack } from '../math/track';

export const FRAMING_RATE = 30;

/** values: [cx, cy, zoom, bubbleScale, voiceLevel] */
export type FramingPath = SampledTrack<[number, number, number, number, number]>;

export interface FramingInput {
  duration: number;
  webcamAspect: number;  // source w/h
  bubbleAspect: number;  // bubble w/h
  face: readonly FaceSample[]; // in project time, normalized to the webcam frame
  vad: VadData | null;
  style: Pick<WebcamStyle, 'faceTracking' | 'voiceZoom'>;
}

/** Height fraction of the source covered by a cover-fit crop with this bubble aspect. */
export function coverHeightFraction(webcamAspect: number, bubbleAspect: number): number {
  // if the bubble is wider than the source, the crop uses full width and a fraction of height
  return bubbleAspect > webcamAspect ? webcamAspect / bubbleAspect : 1;
}

export function solveFraming(input: FramingInput): FramingPath {
  const rate = FRAMING_RATE;
  const dt = 1 / rate;
  const n = Math.max(2, Math.ceil(Math.max(0, input.duration) * rate) + 1);
  const ft = input.style.faceTracking;
  const vz = input.style.voiceZoom;
  const coverH = coverHeightFraction(input.webcamAspect, input.bubbleAspect);
  const faces = input.face.filter((f) => f.score >= 0.5).sort((a, b) => a.t - b.t);

  let tgt = { cx: 0.5, cy: 0.5, zoom: 1 };
  let lastFaceT = -Infinity;
  let fi = 0;
  let cxS: SpringState = { x: 0.5, v: 0 };
  let cyS: SpringState = { x: 0.5, v: 0 };
  let zS: SpringState = { x: 0, v: 0 };   // log face zoom
  let vS: SpringState = { x: 0, v: 0 };   // voice amount 0..1
  const values: Array<[number, number, number, number, number]> = new Array(n);

  for (let i = 0; i < n; i++) {
    const t = i / rate;
    // ----- face target ---------------------------------------------------
    if (ft.enabled && faces.length) {
      while (fi < faces.length - 1 && faces[fi + 1].t <= t) fi++;
      const f = faces[fi];
      if (Math.abs(f.t - t) < 0.5) {
        lastFaceT = t;
        const fcx = f.x;
        const fcy = f.y - f.h * 0.08; // a little headroom: eyes sit above center
        const want = clamp((ft.framing * coverH) / Math.max(0.02, f.h), ft.minZoom, ft.maxZoom);
        // dead zone: ignore small face jitter
        if (Math.hypot(fcx - tgt.cx, fcy - tgt.cy) > ft.deadZone) { tgt.cx = fcx; tgt.cy = fcy; }
        if (Math.abs(Math.log(want / tgt.zoom)) > 0.06) tgt.zoom = want;
      } else if (t - lastFaceT > 2) {
        tgt = { cx: 0.5, cy: 0.5, zoom: 1 }; // face lost for 2 s → back to neutral
      }
    }

    // ----- voice target ----------------------------------------------------
    let speaking = 0;
    let level = 0;
    if (input.vad) {
      for (const s of input.vad.segments) { if (s.start > t) break; if (t <= s.end) { speaking = 1; break; } }
      level = input.vad.level[Math.round(t * input.vad.rate)] ?? 0;
    }
    const vTarget = vz.enabled ? speaking : 0;

    // ----- springs -----------------------------------------------------
    const fFace = Math.max(0.05, ft.smoothing);
    cxS = springStep(cxS, tgt.cx, fFace, dt);
    cyS = springStep(cyS, tgt.cy, fFace, dt);
    zS = springStep(zS, Math.log(tgt.zoom), fFace, dt);
    vS = springStep(vS, vTarget, Math.max(0.05, vz.speed), dt);
    const voice = clamp(vS.x, 0, 1.2);
    const zoom = clamp(Math.exp(zS.x) * (1 + (vz.zoom - 1) * voice), 1, Math.max(ft.maxZoom, vz.maxZoom));
    const bubbleScale = 1 + vz.growBubble * (vz.enabled ? voice : 0);

    // keep the crop inside the frame
    const halfW = (coverH * input.bubbleAspect) / input.webcamAspect / 2 / zoom;
    const halfH = coverH / 2 / zoom;
    const cx = clamp(cxS.x, halfW, 1 - halfW);
    const cy = clamp(cyS.x, halfH, 1 - halfH);
    values[i] = [cx, cy, zoom, bubbleScale, level];
  }
  return { t0: 0, rate, values };
}

export function framingAt(p: FramingPath, t: number): { cx: number; cy: number; zoom: number; bubbleScale: number; level: number } {
  const v = sampleAt(p, t);
  if (v.length < 5) return { cx: 0.5, cy: 0.5, zoom: 1, bubbleScale: 1, level: 0 };
  return { cx: v[0], cy: v[1], zoom: v[2], bubbleScale: v[3], level: v[4] };
}
