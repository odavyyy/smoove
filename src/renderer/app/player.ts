/**
 * Editor preview. Uses the same frame-exact decoder (WebCodecs) and the same
 * renderFrame() as export, so what you see is what gets encoded. Playback is
 * paced by the wall clock; if decoding falls behind, frames are skipped (the
 * export never skips).
 */
import { Mp4FrameSource, httpReader } from '../media/mp4source';
import { buildScene, outputSize, type Scene, type SceneCache } from '../render/scene';
import { renderFrame, webcamTimeFor, registerCursorImage, screenView, toFlat, webcamBubbleRect, type BubbleRect } from '../render/compositor';
import type { CameraPath } from '@core/camera/solver';
import { framingAt } from '@core/webcam/framing';
import { createSegmenter, MaskMaker } from '../analysis/vision';
import { outputToSource, totalOut } from '@core/time/timeline';
import { projectToStream } from '@core/time/clock';
import { duckAmount, mergeSpeech } from '@core/audio/mixgraph';
import { playClickNow } from '../audio/clicks';
import { AutoQuality, LEVELS, MIN_FRAME_MS, type PreviewQuality } from '@core/preview/quality';
import type { EditorStore } from './store';
import type { CapturedStream, VadData } from '@shared/project';

/** Geometry of the frame on screen, in canvas px. */
export type StageView = ReturnType<typeof screenView> & { W: number; H: number; t: number; bubble: BubbleRect | null };

async function source(url: string): Promise<Mp4FrameSource> {
  const r = httpReader(url);
  const s = new Mp4FrameSource(r.read, await r.size());
  await s.init();
  return s;
}

const even = (n: number) => Math.max(2, 2 * Math.round(n / 2));

export class Player {
  outT = 0;
  playing = false;
  loop = false;
  onTime?: (t: number) => void;
  /** After a frame is on screen. */
  onDraw?: () => void;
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
  private wantStill = false;
  private raf = 0;
  private lastWall = 0;
  private audio: Array<{ el: HTMLAudioElement; gain: GainNode; kind: 'mic' | 'system' | 'music' }> = [];
  private actx: AudioContext | null = null;
  private speech: { from: VadData | null; merged: ReturnType<typeof mergeSpeech> } = { from: null, merged: [] };
  private lastSegIndex = -1;
  private disposed = false;
  private resizeObs: ResizeObserver;
  private lastSrcT = 0;
  private quality: PreviewQuality = 'auto';
  private auto = new AutoQuality();
  private tilted = false;
  private sharpen: ReturnType<typeof setTimeout> | null = null;
  /** Frames drawn since `from`, to know how fast the playback really runs. */
  private pace = { from: 0, frames: 0 };
  /** The level changed (chosen, or lowered by itself). */
  onQuality?: () => void;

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
    this.audio = this.audio.filter((a) => { if (a.kind === kind) { a.el.pause(); a.el.src = ''; a.gain.disconnect(); return false; } return true; });
    const url = this.store.urls[kind];
    if (!url) return;
    const el = new Audio();
    el.crossOrigin = 'anonymous'; // before src: otherwise Web Audio plays silence
    el.src = url;
    el.preload = 'auto';
    el.preservesPitch = true;
    // an <audio> element stops at 100%; the gain node goes up to 200%, like the export
    this.actx ??= new AudioContext();
    const gain = this.actx.createGain();
    this.actx.createMediaElementSource(el).connect(gain).connect(this.actx.destination);
    this.audio.push({ el, gain, kind });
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
    this.canvas.style.width = `${W / dpr}px`;
    this.canvas.style.height = `${H / dpr}px`;
    const r = buildScene(this.store.project, s, W, H, this.cache);
    this.scene = r.scene;
    this.cache = r.cache;
    this.sceneVersion = this.store.version;
    return this.scene;
  }

  /** Index in LEVELS used while playing or dragging. */
  get level(): number { return this.quality === 'auto' ? this.auto.level : LEVELS.findIndex((l) => l.id === this.quality); }
  setQuality(q: PreviewQuality): void {
    this.quality = q;
    this.auto.reset();
    this.pace.from = 0;
    this.onQuality?.();
    this.request();
  }

  /** Once per second of playback: lower the automatic quality if it is not keeping up. */
  private measure(now: number): void {
    const p = this.pace;
    // hidden or minimised windows get few animation frames: that is not slowness
    if (this.quality !== 'auto' || document.hidden) { p.from = 0; return; }
    if (!p.from) { p.from = now + 400; p.frames = 0; return; } // opening the audio and seeking are not counted
    if (now < p.from) { p.frames = 0; return; }
    if (now - p.from < 1000) return;
    const changed = this.auto.sample((p.frames * 1000) / (now - p.from));
    p.from = changed ? 0 : now; p.frames = 0;
    if (changed) this.onQuality?.();
  }

  /** Render the frame at output time t (coalesces requests while busy). */
  request(t = this.outT, still = false): void {
    this.want = t;
    this.wantStill = still;
    if (!this.busy) void this.pump();
  }

  private async pump(): Promise<void> {
    this.busy = true;
    try {
      while (this.want !== null && !this.disposed) {
        const t = this.want;
        this.want = null;
        await this.draw(t, this.wantStill);
      }
    } catch (e) {
      if (!this.disposed) this.onError?.(`Falha na prévia: ${(e as Error).message}`);
    } finally { this.busy = false; }
  }

  private async draw(outT: number, still: boolean): Promise<void> {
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
    // the 3D camera changes how heavy a frame is: judge again
    if (this.tilted !== !!scene.pose) { this.tilted = !!scene.pose; this.auto.reset(); this.pace.from = 0; this.onQuality?.(); }
    // a still picture is always drawn at full quality, once things stop moving
    const lv = LEVELS[this.level];
    if (this.sharpen) { clearTimeout(this.sharpen); this.sharpen = null; }
    const light = lv.scale < 1 && (this.playing || !still);
    if (light && !this.playing) this.sharpen = setTimeout(() => { this.sharpen = null; if (!this.playing) this.request(this.outT, true); }, 180);
    // same scene (camera, cursor, geometry), fewer pixels
    const px = light ? { ...scene, width: even(scene.width * lv.scale), height: even(scene.height * lv.scale) } : scene;
    // resizing clears the canvas, so only right before drawing
    if (this.canvas.width !== px.width || this.canvas.height !== px.height) { this.canvas.width = px.width; this.canvas.height = px.height; }
    this.pace.frames++;
    renderFrame(this.ctx, px, srcT, {
      samples: light ? lv.samples : undefined,
      screen: frame, screenW: this.screen.width, screenH: this.screen.height,
      webcam: cam, webcamW: cam?.displayWidth, webcamH: cam?.displayHeight, webcamMask: mask, images: this.images,
    });
    if (this.playing) this.syncAudio(map.index, srcT, map.speed, outT);
    this.lastSrcT = srcT;
    this.onDraw?.();
  }

  // ------------------------------------------------------------- transport
  seek(t: number): void {
    this.outT = Math.max(0, Math.min(this.duration, t));
    this.lastSegIndex = -1;
    this.pace.from = 0;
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
    void this.actx?.resume();
    this.lastWall = performance.now();
    this.lastSegIndex = -1;
    this.pace.from = 0;
    this.onState?.();
    const tick = (now: number) => {
      if (!this.playing) return;
      this.raf = requestAnimationFrame(tick);
      if (now - this.lastWall < MIN_FRAME_MS) return; // fast monitors: no use in drawing 240 times a second
      this.measure(now);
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
    };
    this.raf = requestAnimationFrame(tick);
  }
  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.request(); // back to full quality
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
      a.gain.gain.value = Math.max(0, tr.volume * fadeIn * fadeOut * (a.kind === 'music' ? this.duck(srcT) : 1));
      let target: number;
      if (a.kind === 'music') {
        const mus = st.music;
        target = mus.offset + outT;
        const d = a.el.duration;
        if (isFinite(d) && d > 0 && target >= d) { if (mus.loop) target = mus.offset + ((target - mus.offset) % Math.max(0.1, d - mus.offset)); else { a.el.pause(); continue; } }
        a.el.playbackRate = 1;
      } else {
        target = projectToStream(rec.screen, stream!, srcT);
        a.el.playbackRate = Math.max(0.0625, Math.min(16, speed)); // the range Chromium accepts
      }
      if (target < 0) { a.el.pause(); continue; }
      // a plain split plays straight through: only a real jump needs a seek (which is audible)
      if (Math.abs(a.el.currentTime - target) > (reseek ? 0.05 : 0.2)) a.el.currentTime = target;
      if (a.el.paused) void a.el.play().catch(() => { /* not yet loaded */ });
    }
  }

  /** Music gain under speech, same shape as the export (duckExpression: 150 ms ramps). */
  private duck(t: number): number {
    const amount = this.store.edit.audio.music.duckOnVoice;
    const vad = this.store.project.vad;
    if (this.speech.from !== vad) this.speech = { from: vad, merged: mergeSpeech(vad?.segments ?? []) };
    return 1 - amount * duckAmount(this.speech.merged, t);
  }

  get currentSourceTime(): number { return this.lastSrcT; }
  get camera(): CameraPath | null { return this.ensureScene()?.camera ?? null; }

  /** Preview position (0..1 of the canvas) → normalized screen-video position at the current frame. */
  previewToSource(u: number, v: number): { x: number; y: number } | null {
    const g = this.view();
    if (!g) return null;
    const p = toFlat(g, u * g.W, v * g.H);
    if (!p) return null;
    const x = (p.x - g.dx) / g.dw; const y = (p.y - g.dy) / g.dh;
    return { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) };
  }

  /** Where the screen and the webcam are in the frame on screen. */
  view(): StageView | null {
    const scene = this.ensureScene();
    if (!scene || !this.screen) return null;
    const t = this.lastSrcT;
    const bubble = this.webcam && scene.edit.webcam.enabled
      ? webcamBubbleRect(scene.edit, scene.width, scene.height, scene.framing ? framingAt(scene.framing, t).bubbleScale : 1) : null;
    return { ...screenView(scene, t, this.screen.width, this.screen.height), W: scene.width, H: scene.height, t, bubble };
  }

  dispose(): void {
    this.disposed = true;
    if (this.sharpen) clearTimeout(this.sharpen);
    this.pause();
    this.resizeObs.disconnect();
    for (const a of this.audio) { a.el.pause(); a.el.src = ''; }
    void this.actx?.close();
    this.screen?.close();
    this.webcam?.close();
    this.masker?.close();
    for (const b of this.images.values()) b.close();
  }
}
