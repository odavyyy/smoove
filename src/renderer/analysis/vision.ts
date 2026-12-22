/**
 * On-device vision (MediaPipe Tasks Vision): face detection for webcam
 * framing and selfie segmentation for webcam background modes. WASM + models
 * are served from the app bundle via smoove-media:// — no network access.
 */
import { FilesetResolver, FaceDetector, ImageSegmenter } from '@mediapipe/tasks-vision';

export interface VisionAssets { wasmBase: string; faceModel: string; segModel: string }

let fileset: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>> | null = null;

async function getFileset(a: VisionAssets) {
  fileset ??= await FilesetResolver.forVisionTasks(a.wasmBase);
  return fileset;
}

export async function createFaceDetector(a: VisionAssets): Promise<{ detector: FaceDetector; delegate: 'GPU' | 'CPU' }> {
  const fs = await getFileset(a);
  for (const delegate of ['GPU', 'CPU'] as const) {
    try {
      const detector = await FaceDetector.createFromOptions(fs, {
        baseOptions: { modelAssetPath: a.faceModel, delegate },
        runningMode: 'VIDEO',
        minDetectionConfidence: 0.5,
      });
      return { detector, delegate };
    } catch (e) {
      if (delegate === 'CPU') throw e;
    }
  }
  throw new Error('unreachable');
}

export async function createSegmenter(a: VisionAssets): Promise<{ segmenter: ImageSegmenter; delegate: 'GPU' | 'CPU' }> {
  const fs = await getFileset(a);
  for (const delegate of ['GPU', 'CPU'] as const) {
    try {
      const segmenter = await ImageSegmenter.createFromOptions(fs, {
        baseOptions: { modelAssetPath: a.segModel, delegate },
        runningMode: 'VIDEO',
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      });
      return { segmenter, delegate };
    } catch (e) {
      if (delegate === 'CPU') throw e;
    }
  }
  throw new Error('unreachable');
}

/**
 * Run the segmenter on one frame and return an alpha mask canvas (person = opaque).
 * The confidence mask is soft (0..1), which gives natural edges.
 */
export class MaskMaker {
  private canvas: OffscreenCanvas | null = null;
  private lastTs = -1;
  private lastFrame = NaN;
  constructor(private seg: ImageSegmenter) {}

  mask(frame: TexImageSource, timestampMs: number): OffscreenCanvas | null {
    // 30 fps camera in a 60 fps video: the same camera frame comes twice, reuse its mask
    const id = frame instanceof VideoFrame ? frame.timestamp : NaN;
    if (this.canvas && id === this.lastFrame) return this.canvas;
    // MediaPipe requires strictly increasing timestamps in VIDEO mode
    const ts = timestampMs <= this.lastTs ? this.lastTs + 1 : timestampMs;
    this.lastTs = ts;
    const res = this.seg.segmentForVideo(frame, ts);
    const m = res.confidenceMasks?.[0];
    if (!m) { res.close(); this.lastFrame = NaN; return null; }
    const w = m.width; const h = m.height;
    const data = m.getAsFloat32Array();
    if (!this.canvas || this.canvas.width !== w || this.canvas.height !== h) this.canvas = new OffscreenCanvas(w, h);
    const ctx = this.canvas.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    for (let i = 0; i < data.length; i++) {
      // slight contrast curve to tighten the edge without hard aliasing
      const v = Math.min(1, Math.max(0, (data[i] - 0.25) / 0.5));
      img.data[i * 4 + 3] = v * 255;
    }
    ctx.putImageData(img, 0, 0);
    res.close();
    this.lastFrame = id;
    return this.canvas;
  }

  close(): void { this.seg.close(); }
}
