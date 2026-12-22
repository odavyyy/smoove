/**
 * Renderer-side capture of webcam, microphone and system audio with
 * MediaRecorder. Chunks stream to the main process (no RAM buildup); every
 * start/pause/resume/stop is stamped in the MAIN process clock so the streams
 * line up with the screen recording.
 */
import { intervalsFromMarks } from '@core/time/clock';
import type { StreamInterval } from '@shared/project';

type Kind = 'webcam' | 'mic' | 'system';

/** Offset (ms) to convert this renderer's epoch to main's epoch: best of N pings. */
export function measureClockOffset(n = 9): number {
  let best = { rtt: Infinity, off: 0 };
  for (let i = 0; i < n; i++) {
    const t1 = performance.timeOrigin + performance.now();
    const m = window.smoove.clockNow();
    const t2 = performance.timeOrigin + performance.now();
    if (t2 - t1 < best.rtt) best = { rtt: t2 - t1, off: m - (t1 + t2) / 2 };
  }
  return best.off;
}

export interface DeviceChoice { webcamId: string | null; micId: string | null; systemAudio: boolean; webcamQuality: '720p' | '1080p' }

class StreamRec {
  rec: MediaRecorder;
  marks: Array<{ start: number; end: number }> = [];
  private open: number | null = null;
  private stopped: Promise<void>;
  private pending: Promise<void>[] = [];
  width?: number;
  height?: number;
  label?: string;

  constructor(readonly kind: Kind, readonly stream: MediaStream, private clock: () => number) {
    const video = kind === 'webcam';
    const mime = video
      ? ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m))!
      : ['audio/webm;codecs=opus', 'audio/webm'].find((m) => MediaRecorder.isTypeSupported(m))!;
    this.rec = new MediaRecorder(stream, video ? { mimeType: mime, videoBitsPerSecond: 8_000_000 } : { mimeType: mime, audioBitsPerSecond: 160_000 });
    const vt = stream.getVideoTracks()[0];
    const at = stream.getAudioTracks()[0];
    if (vt) { const s = vt.getSettings(); this.width = s.width; this.height = s.height; this.label = vt.label; }
    else if (at) this.label = at.label;
    this.rec.ondataavailable = (e) => {
      if (!e.data.size) return;
      this.pending.push(e.data.arrayBuffer().then((b) => window.smoove.rec.chunk(kind, b)));
    };
    this.stopped = new Promise((r) => { this.rec.onstop = () => r(); });
  }

  start(onLost: (kind: Kind) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const name = { webcam: 'A webcam', mic: 'O microfone', system: 'O áudio do sistema' }[this.kind];
      // a device that died between opening and starting would never fire onstart
      const timer = setTimeout(() => reject(new Error(`${name} não começou a gravar. Verifique se outro programa está usando.`)), 8000);
      this.rec.onstart = () => { clearTimeout(timer); this.open = this.clock(); resolve(); };
      // unplugged mid-recording: close the interval at the real end, keep what was recorded
      for (const t of this.stream.getTracks()) t.onended = () => { if (this.open !== null) { this.close(); onLost(this.kind); } };
      try { this.rec.start(1000); } catch (e) { clearTimeout(timer); reject(e as Error); }
    });
  }
  pause(): void { if (this.rec.state === 'recording') { this.rec.pause(); this.close(); } }
  resume(): void { if (this.rec.state === 'paused') { this.rec.resume(); this.open = this.clock(); } }
  private close(): void { if (this.open !== null) { this.marks.push({ start: this.open, end: this.clock() }); this.open = null; } }
  async stop(): Promise<StreamInterval[]> {
    this.close();
    if (this.rec.state !== 'inactive') this.rec.stop();
    await this.stopped;
    await Promise.all(this.pending);
    for (const t of this.stream.getTracks()) t.stop();
    return intervalsFromMarks(this.marks);
  }
  abort(): void { try { if (this.rec.state !== 'inactive') this.rec.stop(); } catch { /* ignore */ } for (const t of this.stream.getTracks()) t.stop(); }
}

export class DeviceCapture {
  private recs: StreamRec[] = [];
  private offset = 0;
  warnings: string[] = [];

  /** Open the devices (permission prompts happen here, before the countdown). */
  async open(c: DeviceChoice): Promise<void> {
    this.offset = measureClockOffset();
    const clock = () => performance.timeOrigin + performance.now() + this.offset;
    const want: Array<'camera' | 'microphone'> = [];
    if (c.webcamId) want.push('camera');
    if (c.micId) want.push('microphone');
    if (want.length) await window.smoove.media.requestAccess(want);
    if (c.webcamId) {
      const [w, hgt] = c.webcamQuality === '1080p' ? [1920, 1080] : [1280, 720];
      try {
        const s = await openCamera({ deviceId: { exact: c.webcamId }, width: { ideal: w }, height: { ideal: hgt }, frameRate: { ideal: 30 } });
        this.recs.push(new StreamRec('webcam', s, clock));
      } catch (e) { this.warnings.push(`Webcam: ${deviceError(e)}. Gravando sem webcam.`); }
    }
    if (c.micId) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: c.micId }, echoCancellation: false, noiseSuppression: true, autoGainControl: false, channelCount: 1 }, video: false });
        this.recs.push(new StreamRec('mic', s, clock));
      } catch (e) { this.warnings.push(`Microfone: ${deviceError(e)}. Gravando sem microfone.`); }
    }
    if (c.systemAudio) {
      try {
        // main answers getDisplayMedia with { audio: 'loopback' }; the video track is dropped
        const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        for (const v of s.getVideoTracks()) { v.stop(); s.removeTrack(v); }
        if (s.getAudioTracks().length) this.recs.push(new StreamRec('system', s, clock));
        else this.warnings.push('Áudio do sistema não disponível nesta plataforma.');
      } catch (e) { this.warnings.push(`Áudio do sistema indisponível (${(e as Error).name}).`); }
    }
  }

  get webcamStream(): MediaStream | null { return this.recs.find((r) => r.kind === 'webcam')?.stream ?? null; }

  async start(onLost: (kind: Kind) => void = () => undefined): Promise<void> { await Promise.all(this.recs.map((r) => r.start(onLost))); }
  pause(): void { for (const r of this.recs) r.pause(); }
  resume(): void { for (const r of this.recs) r.resume(); }

  async stop(): Promise<Array<{ kind: Kind; intervals: StreamInterval[]; width?: number; height?: number; deviceLabel?: string }>> {
    const out = [];
    for (const r of this.recs) out.push({ kind: r.kind, intervals: await r.stop(), width: r.width, height: r.height, deviceLabel: r.label });
    this.recs = [];
    return out.filter((m) => m.intervals.length > 0);
  }
  abort(): void { for (const r of this.recs) r.abort(); this.recs = []; }
}

/**
 * Opens the webcam. Right after another stream released the camera (our own
 * preview, or another app closing) Windows can still report it as busy: retry.
 */
export async function openCamera(video: MediaTrackConstraints): Promise<MediaStream> {
  for (let i = 0; ; i++) {
    try { return await navigator.mediaDevices.getUserMedia({ video, audio: false }); } catch (e) {
      if (i >= 3 || !['NotReadableError', 'AbortError'].includes((e as Error).name)) throw e;
      await new Promise((r) => setTimeout(r, 300 * (i + 1)));
    }
  }
}
/** Device errors in words. */
export function deviceError(e: unknown): string {
  const n = (e as Error).name;
  return { NotReadableError: 'em uso por outro programa', AbortError: 'não respondeu', NotAllowedError: 'bloqueado nas permissões de privacidade do Windows', NotFoundError: 'não encontrado', OverconstrainedError: 'não encontrado' }[n] ?? n;
}

/** Live input level 0..1 for a mic preview meter. */
export function levelMeter(stream: MediaStream, onLevel: (v: number) => void): () => void {
  const ctx = new AudioContext();
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser();
  an.fftSize = 1024;
  src.connect(an);
  const buf = new Float32Array(an.fftSize);
  let raf = 0;
  const tick = () => {
    an.getFloatTimeDomainData(buf);
    let s = 0;
    for (const v of buf) s += v * v;
    const rms = Math.sqrt(s / buf.length);
    onLevel(Math.min(1, Math.max(0, (20 * Math.log10(rms + 1e-9) + 60) / 60)));
    raf = requestAnimationFrame(tick);
  };
  tick();
  return () => { cancelAnimationFrame(raf); void ctx.close(); };
}
