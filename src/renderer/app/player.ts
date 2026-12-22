/**
 * Editor preview. Uses the same frame-exact decoder (WebCodecs) and the same
 * renderFrame() as export, so what you see is what gets encoded. Playback is
 * paced by the wall clock; if decoding falls behind, frames are skipped (the
 * export never skips).
 */
import { Mp4FrameSource, httpReader } from '../media/mp4source';
import { buildScene, outputSize, type Scene, type SceneCache } from '../render/scene';
import { renderFrame, webcamTimeFor, registerCursorImage, cardRect } from '../render/compositor';
import { cameraAt, type CameraPath } from '@core/camera/solver';
import { createSegmenter, MaskMaker } from '../analysis/vision';
import { outputToSource, totalOut } from '@core/time/timeline';
import { projectToStream } from '@core/time/clock';
import { playClickNow } from '../audio/clicks';
import type { EditorStore } from './store';
import type { CapturedStream } from '@shared/project';

async function source(url: string): Promise<Mp4FrameSource> {
  const r = httpReader(url);
  const s = new Mp4FrameSource(r.read, await r.size());
  await s.init();
  return s;
}

export class Player {
  outT = 0;
  playing = false;
  loop = false;
  onTime?: (t: number) => void;
  onState?: () => void;
  onError?: (msg: string) => void;
  screen: Mp4FrameSource | null = null;
  webcam: Mp4FrameSource | null = null;
  private ctx: CanvasRenderingContext2D;
  private scene: Scene | null = null;
  private cache: SceneCache | undefined;
  private sceneVersion = -1;
  private images = new Map<string, ImageBitmap>();
  private masker: MaskMaker | null = null;
  private maskerLoading = false;
  private maskerFailed = false;
  private busy = false;
  private want: number | null = null;
  private raf = 0;
  private lastWall = 0;
  private audio: Array<{ el: HTMLAudioElement; kind: 'mic' | 'system' | 'music' }> = [];
  private lastSegIndex = -1;
  private disposed = false;
  private resizeObs: ResizeObserver;
  private lastSrcT = 0;

  constructor(private store: EditorStore, readonly canvas: HTMLCanvasElement, private box: HTMLElement) {
    this.ctx = canvas.getContext('2d', { alpha: false, desynchronized: true })!;
    this.resizeObs = new ResizeObserver(() => { this.sceneVersion = -1; this.request(); });
    this.resizeObs.observe(box);
  }

  get duration(): number { return totalOut(this.store.edit.segments); }

  async load(): Promise<void> {
    const u = this.store.urls;
    this.screen = await source(u.screen);
    if (u.webcam) {
      try { this.webcam = await source(u.webcam); } catch (e) { this.onError?.(`Webcam não pôde ser carregada: ${(e as Error).message}`); }
    }
    // left the editor while the videos were opening: dispose() had nothing to close yet
    if (this.disposed) { this.screen.close(); this.webcam?.close(); return; }
    for (const kind of ['mic', 'system', 'music'] as const) this.attachAudio(kind);
    this.request();
  }

  attachAudio(kind: 'mic' | 'system' | 'music'): void {
    this.audio = this.audio.filter((a) => { if (a.kind === kind) { a.el.pause(); a.el.src = ''; return false; } return true; });
    const url = this.store.urls[kind];
    if (!url) return;
    const el = new Audio(url);
    el.preload = 'auto';
    el.preservesPitch = true;
    this.audio.push({ el, kind });
  }

  private async ensureAssets(): Promise<void> {
    const e = this.store.edit;
    for (const url of [e.canvas.background.imageDataUrl, e.cursor.imageDataUrl]) {
      if (!url || this.images.has(url)) continue;
      try {
        const bmp = await createImageBitmap(await (await fetch(url)).blob());
        this.images.set(url, bmp);
        if (url === e.cursor.imageDataUrl) registerCursorImage(url, bmp);
      } catch { /* invalid image: compositor falls back */ }
    }
    if (this.webcam && e.webcam.enabled && e.webcam.background.mode !== 'none' && !this.masker && !this.maskerLoading && !this.maskerFailed) {
      this.maskerLoading = true;
      try {
        const assets = (await window.smoove.app.info()).vision as { wasmBase: string; faceModel: string; segModel: string; available: boolean };
        if (assets.available) this.masker = new MaskMaker((await createSegmenter(assets)).segmenter);
        else { this.maskerFailed = true; this.onError?.('Modelos de segmentação ausentes: rode "npm run models".'); }
        if (this.disposed) { this.masker?.close(); this.masker = null; }
      } catch (err) { this.maskerFailed = true; this.onError?.(`Remoção de fundo indisponível: ${(err as Error).message}`); }
      this.maskerLoading = false;
    }
  }

  private ensureScene(): Scene | null {
    if (!this.screen) return null;
    if (this.scene && this.sceneVersion === this.store.version) return this.scene;
    const rect = this.box.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const s = this.store.edit;
    // fit the output aspect inside the stage, cap at 1920 on the long side
    const ref = outputSize(s, this.screen.width, this.screen.height, 1000);
    const k = Math.min((rect.width - 32) / ref.width, (rect.height - 32) / ref.height);
    let W = Math.max(64, Math.round(ref.width * k * dpr));
    let H = Math.max(36, Math.round(ref.height * k * dpr));
    const cap = 1920 / Math.max(W, H);
    if (cap < 1) { W = Math.round(W * cap); H = Math.round(H * cap); }
    W -= W % 2; H -= H % 2;
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    this.canvas.style.width = `${W / dpr}px`;
    this.canvas.style.height = `${H / dpr}px`;
    const r = buildScene(this.store.project, s, W, H, this.cache);
    this.scene = r.scene;
    this.cache = r.cache;
    this.sceneVersion = this.store.version;
    return this.scene;
  }

  /** Render the frame at output time t (coalesces requests while busy). */
  request(t = this.outT): void {
    this.want = t;
    if (!this.busy) void this.pump();
  }

  private async pump(): Promise<void> {
    this.busy = true;
    try {
      while (this.want !== null && !this.disposed) {
        const t = this.want;
        this.want = null;
        await this.draw(t);
      }
    } catch (e) {
      if (!this.disposed) this.onError?.(`Falha na prévia: ${(e as Error).message}`);
    } finally { this.busy = false; }
  }

  private async draw(outT: number): Promise<void> {
    await this.ensureAssets();
    if (this.disposed) return;
    const scene = this.ensureScene();
    if (!scene || !this.screen) return;
    const segs = this.store.edit.segments;
    if (!segs.length) { this.ctx.fillStyle = '#0a0b0e'; this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height); return; }
    const map = outputToSource(segs, Math.min(outT, Math.max(0, this.duration - 1e-4)));
    const srcT = map.srcTime;
    const frame = await this.screen.frameAt(srcT);
    if (this.disposed) return;
    let cam: VideoFrame | null = null;
    let mask: OffscreenCanvas | null = null;
    if (this.webcam && this.store.edit.webcam.enabled) {
      cam = await this.webcam.frameAt(Math.max(0, webcamTimeFor(scene, srcT)));
      if (this.disposed) return;
      if (cam && this.masker && this.store.edit.webcam.background.mode !== 'none') mask = this.masker.mask(cam, Math.round(performance.now()));
    }
    renderFrame(this.ctx, scene, srcT, {
      screen: frame, screenW: this.screen.width, screenH: this.screen.height,
      webcam: cam, webcamW: cam?.displayWidth, webcamH: cam?.displayHeight, webcamMask: mask, images: this.images,
    });
    if (this.playing) this.syncAudio(map.index, srcT, map.speed, outT);
    this.lastSrcT = srcT;
  }

  // ------------------------------------------------------------- transport
  seek(t: number): void {
    this.outT = Math.max(0, Math.min(this.duration, t));
    this.lastSegIndex = -1;
    this.onTime?.(this.outT);
    if (this.playing) for (const a of this.audio) a.el.pause();
    this.request();
  }
  step(frames: number): void {
    const fps = this.store.project.manifest.recording.screen.fps || 30;
    this.pause();
    this.seek(Math.round(this.outT * fps + frames) / fps);
  }
  toggle(): void { if (this.playing) this.pause(); else this.play(); }
  play(): void {
    if (this.playing || !this.screen) return;
    if (this.outT >= this.duration - 0.02) this.outT = 0;
    this.playing = true;
    this.lastWall = performance.now();
    this.lastSegIndex = -1;
    this.onState?.();
    const tick = (now: number) => {
      if (!this.playing) return;
      const dt = (now - this.lastWall) / 1000;
      this.lastWall = now;
      const prev = this.outT;
      this.outT += dt;
      if (this.outT >= this.duration) {
        if (this.loop) { this.outT = 0; this.lastSegIndex = -1; } else { this.outT = this.duration; this.pause(); this.request(); this.onTime?.(this.outT); return; }
      }
      this.clickSounds(prev, this.outT);
      this.onTime?.(this.outT);
      this.request();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }
  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.raf);
    for (const a of this.audio) a.el.pause();
    this.onState?.();
  }

  private clickSounds(prevOut: number, curOut: number): void {
    const cs = this.store.edit.cursor.sound;
    if (!cs.enabled || curOut <= prevOut) return;
    const segs = this.store.edit.segments;
    const a = outputToSource(segs, prevOut);
    const b = outputToSource(segs, curOut);
    if (a.index !== b.index) return;
    for (const c of this.store.project.clicks) if (c.t > a.srcTime && c.t <= b.srcTime) playClickNow(cs.preset, cs.volume, c.button);
  }

  private syncAudio(segIndex: number, srcT: number, speed: number, outT: number): void {
    const rec = this.store.project.manifest.recording;
    const st = this.store.edit.audio;
    const reseek = segIndex !== this.lastSegIndex;
    this.lastSegIndex = segIndex;
    for (const a of this.audio) {
      const tr = st[a.kind];
      const stream = a.kind === 'music' ? null : (rec[a.kind] as CapturedStream | undefined);
      if (!tr.enabled || (a.kind !== 'music' && !stream)) { a.el.pause(); continue; }
      const fadeIn = tr.fadeIn > 0 ? Math.min(1, outT / tr.fadeIn) : 1;
      const fadeOut = tr.fadeOut > 0 ? Math.min(1, (this.duration - outT) / tr.fadeOut) : 1;
      a.el.volume = Math.max(0, Math.min(1, tr.volume * fadeIn * fadeOut * (a.kind === 'music' ? this.duck(srcT) : 1)));
      let target: number;
      if (a.kind === 'music') {
        const mus = st.music;
        target = mus.offset + outT;
        const d = a.el.duration;
        if (isFinite(d) && d > 0 && target >= d) { if (mus.loop) target = mus.offset + ((target - mus.offset) % Math.max(0.1, d - mus.offset)); else { a.el.pause(); continue; } }
        a.el.playbackRate = 1;
      } else {
        target = projectToStream(rec.screen, stream!, srcT);
        a.el.playbackRate = Math.max(0.25, Math.min(4, speed));
      }
      if (target < 0) { a.el.pause(); continue; }
      if (reseek || Math.abs(a.el.currentTime - target) > 0.2) a.el.currentTime = target;
      if (a.el.paused) void a.el.play().catch(() => { /* not yet loaded */ });
    }
  }

  /** Music gain under speech, same shape as the export (duckExpression: 150 ms ramps). */
  private duck(t: number): number {
    const amount = this.store.edit.audio.music.duckOnVoice;
    let d = 0;
    for (const s of this.store.project.vad?.segments ?? []) d = Math.max(d, Math.min(1, (t - s.start + 0.15) / 0.15, (s.end + 0.15 - t) / 0.15));
    return 1 - amount * d;
  }

  get currentSourceTime(): number { return this.lastSrcT; }
  get camera(): CameraPath | null { return this.ensureScene()?.camera ?? null; }

  /** Preview position (0..1 of the canvas) → normalized screen-video position at the current frame. */
  previewToSource(u: number, v: number): { x: number; y: number } | null {
    const scene = this.ensureScene();
    if (!scene || !this.screen) return null;
    const W = scene.width; const H = scene.height;
    const card = cardRect(this.store.edit, W, H, this.screen.width, this.screen.height);
    const cam = cameraAt(scene.camera, this.lastSrcT);
    const dw = card.w * cam.zoom; const dh = card.h * cam.zoom;
    const dx = card.x + card.w / 2 - cam.cx * dw;
    const dy = card.y + card.h / 2 - cam.cy * dh;
    const x = (u * W - dx) / dw; const y = (v * H - dy) / dh;
    return { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) };
  }

  dispose(): void {
    this.disposed = true;
    this.pause();
    this.resizeObs.disconnect();
    for (const a of this.audio) { a.el.pause(); a.el.src = ''; }
    this.screen?.close();
    this.webcam?.close();
    this.masker?.close();
    for (const b of this.images.values()) b.close();
  }
}
