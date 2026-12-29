/**
 * Scene = everything renderFrame needs that is derived from the project but
 * expensive to compute: camera path, smoothed cursor, webcam framing path.
 * Rebuilt only when the relevant settings change.
 */
import type { LoadedProject, EditState } from '@shared/project';
import { solveCamera, type CameraPath } from '@core/camera/solver';
import { solvePose, type PosePath } from '@core/camera/pose3d';
import { smoothCursor, type SmoothCursor } from '@core/cursor/smoothing';
import { solveFraming, type FramingPath } from '@core/webcam/framing';
import { cardRect } from './compositor';

export interface Scene {
  project: LoadedProject;
  edit: EditState;
  camera: CameraPath;
  /** Angles of the 3D camera; null when it is off. */
  pose: PosePath | null;
  cursor: SmoothCursor;
  framing: FramingPath | null;
  /** Output canvas size. */
  width: number;
  height: number;
}

export function aspectOf(edit: EditState, srcW: number, srcH: number): number {
  switch (edit.canvas.aspect) {
    case '16:9': return 16 / 9;
    case '9:16': return 9 / 16;
    case '1:1': return 1;
    case '4:3': return 4 / 3;
    case '4:5': return 4 / 5;
    case '21:9': return 21 / 9;
    case 'custom': return Math.max(0.1, edit.canvas.customAspect.w / Math.max(0.1, edit.canvas.customAspect.h));
    default: return srcW > 0 && srcH > 0 ? srcW / srcH : 16 / 9;
  }
}

/** Output size for a target "long side" in pixels (even dimensions). */
export function outputSize(edit: EditState, srcW: number, srcH: number, longSide: number): { width: number; height: number } {
  const a = aspectOf(edit, srcW, srcH);
  const ev = (n: number) => { const r = Math.max(2, Math.round(n)); return r % 2 ? r - 1 : r; };
  return a >= 1 ? { width: ev(longSide), height: ev(longSide / a) } : { width: ev(longSide * a), height: ev(longSide) };
}

export interface SceneCache {
  cameraKey: string; camera: CameraPath;
  poseKey: string; pose: PosePath | null;
  cursorKey: string; cursor: SmoothCursor;
  framingKey: string; framing: FramingPath | null;
}

export function buildScene(project: LoadedProject, edit: EditState, width: number, height: number, cache?: SceneCache): { scene: Scene; cache: SceneCache } {
  const sc = project.manifest.recording.screen;
  const duration = sc.duration;
  // rounded because the preview and the export differ by a fraction of a pixel in shape;
  // upwards, so the camera never stops with a sliver of nothing at the edge
  const card = cardRect(edit, width, height, sc.width, sc.height);
  const view = { x: Math.min(1, Math.ceil((card.w / card.cw) * 500 - 1e-6) / 500), y: Math.min(1, Math.ceil((card.h / card.ch) * 500 - 1e-6) / 500) };
  // a mouse-only recording exports just the cursor layer, which has no camera
  const c3 = edit.camera3d.enabled && sc.backend !== 'cursor-only' ? edit.camera3d : null;
  const edges = c3 && edit.zoom.edges === 'clamp' ? 'loose' : edit.zoom.edges;
  const cameraKey = JSON.stringify([edit.zoom, view, edges]);
  const camera = cache && cache.cameraKey === cameraKey ? cache.camera
    : solveCamera({ duration, width: sc.width, height: sc.height, cursor: project.cursor, clicks: project.clicks, settings: edit.zoom, view, edges });
  const poseKey = c3 ? cameraKey + JSON.stringify([c3.mode, c3.intensity, c3.yaw, c3.pitch, c3.roll, c3.drift, c3.changeEvery]) : '';
  const pose = !c3 ? null : cache && cache.poseKey === poseKey ? cache.pose : solvePose(camera, c3, view);
  const cursorKey = `${edit.cursor.smoothing}|${edit.cursor.speed}|${edit.cursor.wobble}`;
  const cursor = cache && cache.cursorKey === cursorKey ? cache.cursor : smoothCursor(project.cursor, duration, edit.cursor, sc.height);
  const wc = project.manifest.recording.webcam;
  const bubbleAspect = edit.webcam.shape === 'circle' ? 1 : edit.webcam.aspect;
  const framingKey = JSON.stringify([edit.webcam.faceTracking, edit.webcam.voiceZoom, bubbleAspect, project.face.length, project.vad?.segments.length ?? 0]);
  let framing: FramingPath | null = null;
  if (wc) {
    framing = cache && cache.framingKey === framingKey ? cache.framing : solveFraming({
      duration, webcamAspect: wc.width / Math.max(1, wc.height), bubbleAspect,
      face: project.face, vad: project.vad, style: edit.webcam,
    });
  }
  return {
    scene: { project, edit, camera, pose, cursor, framing, width, height },
    cache: { cameraKey, camera, poseKey, pose, cursorKey, cursor, framingKey, framing },
  };
}

