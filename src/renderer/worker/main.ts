/**
 * Export worker (hidden window). Decodes source frames with WebCodecs, renders
 * each output frame with the same renderFrame() as the editor preview, and
 * streams raw frames to FFmpeg's stdin: NV12 converted on the GPU when possible
 * (see nv12.ts), RGBA otherwise. Runs in its own renderer process, so the UI
 * stays responsive during long exports.
 */
import type { ExportJob, ExportProgress } from '@shared/ipc';
import type { WorkerApi } from '../../preload/worker';
import { buildScene } from '../render/scene';
import { renderFrame, renderCursorLayer, webcamTimeFor, registerCursorImage } from '../render/compositor';
import { Mp4FrameSource } from '../media/mp4source';
import { clipToOutput, outputToSource, sourceToOutputs, totalOut } from '@core/time/timeline';
import { buildAudioGraph, speechToOutput, type MixStream } from '@core/audio/mixgraph';
import { acceptsNv12, buildExportArgs, type AudioFileInput } from '@core/export/job';
import { encoderInfo } from '@core/export/encoders';
import { renderClickTrack, encodeWav } from '../audio/clicks';
import { createSegmenter, MaskMaker } from '../analysis/vision';
import { GpuReadbackError, Nv12Readback } from './nv12';

const api = (window as unknown as { smooveWorker: WorkerApi }).smooveWorker;
let cancelled = false;
let currentKill: (() => void) | null = null;
api.onCancel(() => { cancelled = true; currentKill?.(); });

function fileSource(path: string): Mp4FrameSource {
  return new Mp4FrameSource((o, l) => api.readRange(path, o, l), api.fileSize(path));
}

async function loadImages(urls: string[]): Promise<Map<string, ImageBitmap>> {
  const m = new Map<string, ImageBitmap>();
  for (const u of urls) {
    try { m.set(u, await createImageBitmap(await (await fetch(u)).blob())); } catch { /* ignore bad image */ }
  }
  return m;
}

async function run(job: ExportJob, tryGpu = !api.noGpuReadback && !job.noGpu): Promise<void> {
  cancelled = false;
  const t0 = performance.now();
  const s = job.settings;
  const W = s.container === 'gif' ? s.width : s.width;
  const H = s.height;
  const fps = s.fps;
  const segs = job.edit.segments;
  const full = totalOut(segs);
  const r0 = job.range ? Math.max(0, job.range.start) : 0;
  const r1 = job.range ? Math.min(full, job.range.end) : full;
  const total = Math.max(0, r1 - r0);
  const totalFrames = Math.max(1, Math.ceil(total * fps));
  const base: ExportProgress = { jobId: job.jobId, phase: 'preparing', frame: 0, totalFrames, renderFps: 0, etaSec: 0, elapsedSec: 0, encoder: job.encoderId, fallbackReason: job.fallbackReason };
  const progress = (p: Partial<ExportProgress>) => api.send('progress', { ...base, ...p, elapsedSec: (performance.now() - t0) / 1000 });
  progress({});

  const enc = encoderInfo(job.encoderId);
  if (!enc) throw new Error(`Encoder desconhecido: ${job.encoderId}`);

  // ---------- sources ---------------------------------------------------
  // transparent export draws only the cursor: no screen video to decode
  const alpha = !!s.transparent;
  const screen = fileSource(job.media.screen);
  if (!alpha) await screen.init();
  let webcam: Mp4FrameSource | null = null;
  if (!alpha && job.media.webcam && job.edit.webcam.enabled) { webcam = fileSource(job.media.webcam); await webcam.init(); }
  base.decoderHw = alpha ? 'nenhuma (só o cursor)' : screen.hardware === 'yes' ? 'WebCodecs (hardware)' : 'WebCodecs (software)';
  let masker: MaskMaker | null = null;
  if (webcam && job.edit.webcam.background.mode !== 'none' && job.assets.available) {
    try { masker = new MaskMaker((await createSegmenter(job.assets)).segmenter); } catch (e) { api.send('log', `segmenter unavailable: ${(e as Error).message}`); }
  }
  const images = await loadImages([job.edit.canvas.background.imageDataUrl, job.edit.cursor.imageDataUrl].filter((x): x is string => !!x));
  const curImg = job.edit.cursor.imageDataUrl ? images.get(job.edit.cursor.imageDataUrl) : undefined;
  if (curImg) registerCursorImage(job.edit.cursor.imageDataUrl!, curImg);

  // ---------- audio ------------------------------------------------------
  progress({ phase: 'audio' });
  const audioFiles: AudioFileInput[] = [];
  const streams: MixStream[] = [];
  const rec = job.project.manifest.recording;
  // the range export trims the timeline to [r0, r1] by building a sub-edit
  const subSegs = job.range ? clipToOutput(segs, r0, r1) : segs;
  const addStream = (path: string | undefined, stream: typeof rec.mic, settings: typeof job.edit.audio.mic, label: string) => {
    if (!path || !stream || !settings.enabled) return;
    audioFiles.push({ path });
    streams.push({ inputIndex: audioFiles.length, stream, settings, label });
  };
  addStream(job.media.mic, rec.mic, job.edit.audio.mic, 'mic');
  addStream(job.media.system, rec.system, job.edit.audio.system, 'system');
  let music: Parameters<typeof buildAudioGraph>[0]['music'];
  if (job.media.music && job.edit.audio.music.enabled) {
    audioFiles.push({ path: job.media.music });
    music = { inputIndex: audioFiles.length, settings: job.edit.audio.music, skip: r0 };
  }
  let clicks: { inputIndex: number; volume: number } | undefined;
  let clickWav: string | null = null;
  if (!alpha && job.edit.cursor.sound.enabled && job.project.clicks.length && s.container !== 'gif') {
    const events = job.project.clicks.flatMap((c) => sourceToOutputs(subSegs, c.t).map((t) => ({ t, button: c.button })));
    const buf = await renderClickTrack(events, total, job.edit.cursor.sound.preset);
    if (buf) {
      clickWav = `${job.tmpDir}/clicks-${job.jobId}.wav`;
      api.writeFile(clickWav, encodeWav(buf));
      audioFiles.push({ path: clickWav });
      clicks = { inputIndex: audioFiles.length, volume: job.edit.cursor.sound.volume };
    }
  }
  const speechOut = job.project.vad ? speechToOutput(subSegs, job.project.vad.segments) : undefined;
  const graph = s.container === 'gif' || alpha ? null : buildAudioGraph({ screen: rec.screen, segments: subSegs, streams, music, clicks, speechOut, sampleRate: s.audio.sampleRate });

  const graphFile = graph ? `${job.tmpDir}/graph-${job.jobId}.txt` : undefined;
  if (graphFile) api.writeFile(graphFile, new TextEncoder().encode(graph!.filter).buffer as ArrayBuffer);
  const removeTemp = () => { for (const f of [clickWav, graphFile]) if (f) api.removeFile(f); };

  let gpu: Nv12Readback | null = null;
  if (tryGpu && acceptsNv12(s, enc)) {
    try { gpu = await Nv12Readback.create(W, H); } catch (e) { api.send('log', `gpu readback unavailable: ${(e as Error).message}`); }
  }
  api.send('log', `frames: ${gpu ? 'nv12 (gpu)' : 'rgba'}`);

  const args = buildExportArgs({ settings: s, encoder: enc, width: W, height: H, fps, duration: total, outPath: job.outPath, audioFiles: graph ? audioFiles : [], audioGraph: graph, graphFile, input: gpu ? 'nv12' : 'rgba', appName: job.appName });
  api.send('log', `ffmpeg ${args.join(' ')}`);
  const ff = api.spawnEncoder(job.ffmpeg, args);
  currentKill = () => ff.kill();
  let encInfo: { fps?: number; speed?: string; bytes?: number } = {};
  ff.onProgress((p) => { encInfo = { fps: Number(p.fps) || undefined, speed: p.speed, bytes: Number(p.total_size) || undefined }; });

  // ---------- render loop -------------------------------------------------
  const { scene } = buildScene(job.project, job.edit, W, H);
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d', { alpha })!;
  let retry = false;
  let lastReport = 0;
  const renderStart = performance.now();
  // per-stage wall time (ms), reported with the final progress for benchmarks
  const st = { decode: 0, mask: 0, compose: 0, readback: 0, pipe: 0 };
  let tm = 0;
  // with RGBA, the frame before may still be going down the pipe while this one is drawn
  let writing: Promise<void> = Promise.resolve();
  const lap = (k: keyof typeof st) => { const n = performance.now(); st[k] += n - tm; tm = n; };
  try {
    for (let f = 0; f < totalFrames; f++) {
      if (cancelled) break;
      const outT = r0 + f / fps;
      const map = outputToSource(segs, outT);
      const srcT = map.srcTime;
      tm = performance.now();
      const frame = alpha ? null : await screen.frameAt(srcT);
      let camFrame: VideoFrame | null = null;
      let mask: OffscreenCanvas | null = null;
      if (webcam) {
        camFrame = await webcam.frameAt(Math.max(0, webcamTimeFor(scene, srcT)));
        lap('decode');
        if (camFrame && masker) mask = masker.mask(camFrame, Math.round(srcT * 1000));
        lap('mask');
      } else lap('decode');
      if (alpha) renderCursorLayer(ctx, scene, srcT);
      else renderFrame(ctx, scene, srcT, {
        screen: frame, screenW: screen.width, screenH: screen.height,
        webcam: camFrame, webcamW: camFrame?.displayWidth, webcamH: camFrame?.displayHeight,
        webcamMask: mask, images,
      });
      lap('compose');
      if (gpu) {
        // waits only when the GPU or FFmpeg is a few frames behind
        await gpu.push(canvas, (nv12) => ff.write(nv12));
        lap('readback');
      } else {
        const img = ctx.getImageData(0, 0, W, H);
        lap('readback');
        await writing;
        writing = ff.write(new Uint8Array(img.data.buffer));
        writing.catch(() => { /* reported by the next await */ });
        lap('pipe');
      }
      const now = performance.now();
      if (now - lastReport > 250 || f === totalFrames - 1) {
        lastReport = now;
        const rf = (f + 1) / ((now - renderStart) / 1000);
        progress({ phase: 'rendering', frame: f + 1, renderFps: rf, encodeFps: encInfo.fps, speed: encInfo.speed, bytes: encInfo.bytes, etaSec: (totalFrames - f - 1) / Math.max(0.01, rf) });
      }
    }
    tm = performance.now();
    if (!cancelled) await (gpu ? gpu.flush() : writing);
    lap('pipe');
  } catch (e) {
    ff.kill();
    removeTemp();
    if (cancelled) { /* the killed FFmpeg broke the pipe: handled below */ }
    else if (e instanceof GpuReadbackError) {
      api.send('log', `gpu readback failed, starting over with rgba: ${e.message}`);
      await ff.end();
      retry = true;
    } else throw e;
  } finally {
    gpu?.close();
    screen.close();
    webcam?.close();
    await api.closeFiles();
  }

  if (retry && !cancelled) return run(job, false);
  if (cancelled) {
    ff.kill();
    await ff.end();
    api.removeFile(job.outPath);
    removeTemp();
    progress({ phase: 'cancelled' });
    return;
  }
  progress({ phase: 'finalizing', frame: totalFrames });
  const res = await ff.end();
  if (res.stderr.trim()) api.send('log', `ffmpeg stderr (${job.outPath.split(/[\\/]/).pop()}, código ${res.code}): ${res.stderr.slice(-3000)}`);
  removeTemp();
  if (res.code !== 0) {
    api.removeFile(job.outPath);
    throw new Error(`FFmpeg falhou (código ${res.code}): ${res.stderr.trim().split(/\r?\n/).slice(-3).join(' | ')}`);
  }
  progress({ phase: 'done', frame: totalFrames, outPath: job.outPath, bytes: api.exists(job.outPath) ? api.fileSize(job.outPath) : undefined, renderFps: totalFrames / ((performance.now() - renderStart) / 1000), stagesMs: Object.fromEntries(Object.entries(st).map(([k, v]) => [k, v / totalFrames])) });
}


api.onJob((job) => {
  run(job as ExportJob).catch((e: Error) => {
    api.send('error', { jobId: (job as ExportJob).jobId, message: e.message });
  });
});
api.send('log', 'worker ready');
