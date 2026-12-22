/**
 * Frame-exact MP4 video access for export: mp4box.js parses the sample table
 * (only the moov box is read up front), sample bytes are read on demand by
 * offset, and WebCodecs VideoDecoder (hardware-accelerated when the GPU/driver
 * offers it) decodes them. Requests must be mostly monotonic (export renders
 * forward); backwards or far jumps re-seek from the previous keyframe.
 */
import { createFile, DataStream, Endianness, MP4BoxBuffer, type Sample } from 'mp4box';

export type ByteReader = (offset: number, length: number) => Promise<Uint8Array>;

interface Entry { cts: number; dts: number; offset: number; size: number; sync: boolean; duration: number }

export class Mp4FrameSource {
  width = 0;
  height = 0;
  duration = 0;
  hardware: 'unknown' | 'yes' | 'no' = 'unknown';
  private samples: Entry[] = [];      // decode order
  private ptsSorted: number[] = [];   // cts values sorted
  private indexOfCts = new Map<number, number>(); // cts → decode-order index
  private timescale = 1;
  private config: VideoDecoderConfig | null = null;
  private decoder: VideoDecoder | null = null;
  private nextFeed = 0;
  private frames: VideoFrame[] = [];
  private waiters: Array<() => void> = [];
  private current: VideoFrame | null = null;
  private error: Error | null = null;
  private closed = false;

  constructor(private read: ByteReader, private size: number) {}

  async init(): Promise<void> {
    const file = createFile();
    let info: { tracks: Array<{ id: number; codec: string; video?: { width: number; height: number }; timescale: number; duration: number; type?: string }> } | null = null;
    file.onReady = (i) => { info = i as unknown as typeof info; };
    file.onError = (e: string) => { this.error = new Error(e); };
    // read progressively until moov is parsed (faststart files: first chunk)
    let pos = 0;
    const step = 1 << 20;
    while (!info && pos < this.size && !this.error) {
      const len = Math.min(step * (pos === 0 ? 1 : 4), this.size - pos);
      const bytes = await this.read(pos, len);
      const buf = MP4BoxBuffer.fromArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, pos);
      const next = file.appendBuffer(buf, pos + len >= this.size);
      pos = typeof next === 'number' && next > pos ? next : pos + len;
    }
    if (this.error) throw this.error;
    if (!info) throw new Error('MP4 sem índice (moov) legível.');
    const track = (info as NonNullable<typeof info>).tracks.find((t) => t.video);
    if (!track) throw new Error('MP4 sem trilha de vídeo.');
    const trak = file.getTrackById(track.id) as unknown as { samples: Sample[]; mdia: { minf: { stbl: { stsd: { entries: Array<Record<string, { write(s: DataStream): void } | undefined>> } } } } };
    this.timescale = track.timescale;
    this.width = track.video!.width;
    this.height = track.video!.height;
    this.samples = trak.samples.map((s) => ({ cts: s.cts, dts: s.dts, offset: s.offset, size: s.size, sync: s.is_sync, duration: s.duration }));
    // B-frames shift every cts by a constant that the MP4 edit list undoes; without this
    // the picture (e.g. the webcam, x264) would be shown a couple of frames late
    const first = this.samples.reduce((m, s) => Math.min(m, s.cts), Infinity);
    if (Number.isFinite(first)) for (const s of this.samples) s.cts -= first;
    this.samples.forEach((s, i) => this.indexOfCts.set(s.cts, i));
    this.ptsSorted = this.samples.map((s) => s.cts).sort((a, b) => a - b);
    const last = this.samples.reduce((m, s) => Math.max(m, s.cts + s.duration), 0);
    this.duration = last / this.timescale;

    const entry = trak.mdia.minf.stbl.stsd.entries[0];
    const box = entry.avcC ?? entry.hvcC ?? entry.vpcC ?? entry.av1C;
    let description: Uint8Array | undefined;
    if (box) {
      const ds = new DataStream(undefined, 0, Endianness.BIG_ENDIAN);
      box.write(ds);
      description = new Uint8Array(ds.buffer, 8); // skip box header
    }
    const base: VideoDecoderConfig = { codec: track.codec.startsWith('vp08') ? 'vp8' : track.codec, codedWidth: this.width, codedHeight: this.height, description, optimizeForLatency: false };
    for (const hw of ['prefer-hardware', 'no-preference'] as const) {
      const cfg = { ...base, hardwareAcceleration: hw };
      const ok = await VideoDecoder.isConfigSupported(cfg).catch(() => ({ supported: false }));
      if (ok.supported) { this.config = cfg; this.hardware = hw === 'prefer-hardware' ? 'yes' : 'no'; break; }
    }
    if (!this.config) throw new Error(`Decodificador WebCodecs indisponível para ${track.codec}.`);
    this.resetDecoder(0);
  }

  private resetDecoder(from: number): void {
    if (this.closed) return; // closed during init(): do not open a decoder nobody will release
    try { this.decoder?.close(); } catch { /* ignore */ }
    for (const f of this.frames) f.close();
    this.frames = [];
    this.decoder = new VideoDecoder({
      output: (f) => { this.frames.push(f); this.wake(); },
      error: (e) => { this.error = e instanceof Error ? e : new Error(String(e)); this.wake(); },
    });
    this.decoder.configure(this.config!);
    this.nextFeed = from;
  }

  /**
   * Chromium can report 'prefer-hardware' as supported and then fail when the
   * decoder actually starts (no GPU decode: VMs, CI runners, some drivers).
   * In that case switch to software once and restart from the keyframe at or
   * before sample `idx`. Returns false when there is nothing left to try.
   */
  private fallbackToSoftware(idx: number): boolean {
    if (this.hardware !== 'yes' || !this.config) return false;
    console.warn('VideoDecoder failed with hardware decoding, switching to software:', this.error?.message);
    this.config = { ...this.config, hardwareAcceleration: 'prefer-software' };
    this.hardware = 'no';
    this.error = null;
    let k = Math.max(0, Math.min(idx, this.samples.length - 1));
    while (k > 0 && !this.samples[k].sync) k--;
    this.current?.close();
    this.current = null;
    this.resetDecoder(k);
    return true;
  }

  private wake(): void { const w = this.waiters; this.waiters = []; w.forEach((f) => f()); }
  private waitOutput(): Promise<void> { return new Promise((r) => this.waiters.push(r)); }

  /** cts (in timescale units) of the frame displayed at time t. */
  private targetCts(t: number): number {
    const want = Math.round(t * this.timescale);
    const arr = this.ptsSorted;
    let lo = 0; let hi = arr.length - 1; let ans = arr[0] ?? 0;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (arr[mid] <= want) { ans = arr[mid]; lo = mid + 1; } else hi = mid - 1; }
    return ans;
  }

  private async feed(n: number): Promise<void> {
    for (let k = 0; k < n && this.nextFeed < this.samples.length; k++) {
      if (this.decoder!.state === 'closed') { this.error ??= new Error('O decodificador de vídeo fechou.'); return; }
      const s = this.samples[this.nextFeed++];
      const data = await this.read(s.offset, s.size);
      // the decoder can close while we were reading (async error): stop, frameAt handles it
      if ((this.decoder!.state as CodecState) === 'closed') { this.error ??= new Error('O decodificador de vídeo fechou.'); return; }
      this.decoder!.decode(new EncodedVideoChunk({ type: s.sync ? 'key' : 'delta', timestamp: Math.round((s.cts * 1e6) / this.timescale), duration: Math.round((s.duration * 1e6) / this.timescale), data }));
    }
  }

  /** The decoded frame shown at time t (seconds). The returned frame stays valid until the next call. Null once closed. */
  async frameAt(t: number): Promise<VideoFrame | null> {
    if (this.closed || !this.samples.length) return null;
    const cts = this.targetCts(Math.max(0, t));
    if (this.error) {
      if (this.fallbackToSoftware((this.indexOfCts.get(cts) ?? 0))) return this.frameAt(t);
      throw this.error;
    }
    const tsUs = Math.round((cts * 1e6) / this.timescale);
    if (this.current && this.current.timestamp === tsUs) return this.current;

    const idx = (this.indexOfCts.get(cts) ?? 0);
    const alreadyPast = this.current && this.current.timestamp > tsUs;
    const farAhead = idx - this.nextFeed > 120;
    if (alreadyPast || farAhead || idx < this.nextFeed - 60) {
      let k = idx;
      while (k > 0 && !this.samples[k].sync) k--;
      this.current?.close();
      this.current = null;
      this.resetDecoder(k);
    }

    for (;;) {
      // close() ran while we were waiting: without this the loop never yields and hangs the window
      if (this.closed) return null;
      if (this.error) {
        if (this.fallbackToSoftware(idx)) return this.frameAt(t);
        throw this.error;
      }
      // drop frames before the target, keep the one at target
      let hit: VideoFrame | null = null;
      const keep: VideoFrame[] = [];
      for (const f of this.frames) {
        if (f.timestamp === tsUs) hit = f;
        else if (f.timestamp < tsUs) f.close();
        else keep.push(f);
      }
      this.frames = keep;
      if (hit) { this.current?.close(); this.current = hit; return hit; }
      if (this.nextFeed < this.samples.length) {
        if (this.decoder!.decodeQueueSize < 6) await this.feed(4);
        else await Promise.race([this.waitOutput(), new Promise((r) => setTimeout(r, 50))]);
        if (this.frames.length === 0 && this.decoder!.decodeQueueSize > 0) await Promise.race([this.waitOutput(), new Promise((r) => setTimeout(r, 50))]);
      } else {
        try { await this.decoder!.flush(); } catch (e) { this.error ??= e instanceof Error ? e : new Error(String(e)); continue; }
        const any = this.frames.find((f) => f.timestamp === tsUs);
        if (!any) {
          // past the end: return the last frame we have
          const lastF = this.frames.pop() ?? this.current;
          if (lastF && lastF !== this.current) { this.current?.close(); this.current = lastF; }
          return this.current;
        }
      }
    }
  }

  close(): void {
    this.closed = true;
    try { this.decoder?.close(); } catch { /* ignore */ }
    for (const f of this.frames) f.close();
    this.current?.close();
    this.frames = [];
    this.current = null;
    this.wake();
  }
}

/** Reader over the smoove-media:// protocol (Range requests), for renderers without fs. */
export function httpReader(url: string): { read: ByteReader; size: () => Promise<number> } {
  return {
    read: async (offset, length) => {
      const r = await fetch(url, { headers: { Range: `bytes=${offset}-${offset + length - 1}` } });
      return new Uint8Array(await r.arrayBuffer());
    },
    size: async () => {
      const r = await fetch(url, { headers: { Range: 'bytes=0-0' } });
      const cr = r.headers.get('Content-Range');
      await r.arrayBuffer();
      return cr ? Number(cr.split('/')[1]) : 0;
    },
  };
}
