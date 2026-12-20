/**
 * Post-recording analysis, all local:
 *  - VAD on the microphone (DSP, Web Worker) → tracks/vad.json (project time)
 *  - face boxes on the webcam (MediaPipe FaceDetector) → tracks/face.json
 */
import type { FaceSample, LoadedProject, VadData } from '@shared/project';
import type { VadOptions } from '@core/audio/vad';
import { vadToProject } from '@core/audio/vad';
import { streamToProject } from '@core/time/clock';
import { Mp4FrameSource, httpReader } from '../media/mp4source';
import { createFaceDetector } from './vision';

const pcmCache = new Map<string, Float32Array>();

export async function analyzeVoice(p: LoadedProject, opts: VadOptions): Promise<VadData | null> {
  const rec = p.manifest.recording;
  if (!rec.mic) return null;
  const key = `${p.dir}|${rec.mic.file}`;
  let pcm = pcmCache.get(key);
  if (!pcm) {
    pcm = new Float32Array(await window.smoove.analysis.pcm(p.dir, rec.mic.file));
    pcmCache.clear();
    pcmCache.set(key, pcm);
  }
  const worker = new Worker(new URL('./vad.worker.ts', import.meta.url), { type: 'module' });
  try {
    const raw = await new Promise<VadData>((resolve, reject) => {
      worker.onmessage = (e) => (e.data.ok ? resolve(e.data.vad) : reject(new Error(e.data.error)));
      worker.onerror = (e) => reject(new Error(e.message));
      worker.postMessage({ pcm: pcm!.slice(), opts });
    });
    const mic = rec.mic;
    return vadToProject(raw, (m) => streamToProject(rec.screen, mic, m), rec.screen.duration);
  } finally { worker.terminate(); }
}

/** Face detection at ~10 fps over the webcam recording. */
export async function analyzeFaces(p: LoadedProject, webcamUrl: string, onProgress: (f: number) => void, signal?: { cancelled: boolean }): Promise<FaceSample[]> {
  const rec = p.manifest.recording;
  if (!rec.webcam) return [];
  const info = await window.smoove.app.info();
  const assets = info.vision as { wasmBase: string; faceModel: string; segModel: string; available: boolean };
  if (!assets.available) throw new Error('Modelos de visão ausentes: rode "npm run models" e reinicie.');
  const { detector } = await createFaceDetector(assets);
  const r = httpReader(webcamUrl);
  const src = new Mp4FrameSource(r.read, await r.size());
  await src.init();
  const out: FaceSample[] = [];
  const step = 0.1;
  try {
    for (let m = 0; m < src.duration; m += step) {
      if (signal?.cancelled) break;
      const frame = await src.frameAt(m);
      if (!frame) continue;
      const res = detector.detectForVideo(frame, Math.round(m * 1000) + 1);
      const best = res.detections.sort((a, b) => (b.categories[0]?.score ?? 0) - (a.categories[0]?.score ?? 0))[0];
      if (best?.boundingBox) {
        const W = frame.displayWidth; const H = frame.displayHeight;
        const bb = best.boundingBox;
        out.push({
          t: streamToProject(rec.screen, rec.webcam, m),
          x: (bb.originX + bb.width / 2) / W, y: (bb.originY + bb.height / 2) / H, w: bb.width / W, h: bb.height / H,
          score: best.categories[0]?.score ?? 0,
        });
      }
      onProgress(Math.min(1, m / src.duration));
      if (out.length % 20 === 0) await new Promise((res) => setTimeout(res, 0));
    }
  } finally {
    src.close();
    detector.close();
  }
  return out;
}
