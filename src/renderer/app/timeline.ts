/**
 * Multi-track timeline in OUTPUT time. Screen segments can be selected,
 * trimmed (edge drag), reordered (drag) and split; other tracks show where
 * each captured stream, speech, clicks and zooms fall after the edit.
 */
import { h, fmtTime } from './ui';
import type { EditorStore } from './store';
import type { Player } from './player';
import { segOutDur, segOutStart, sourceToOutputs, totalOut, trimSegment, moveSegment, outputToSource, localSrcOffset } from '@core/time/timeline';
import { projectToStream, streamToProject } from '@core/time/clock';
import type { CapturedStream, Segment } from '@shared/project';
import type { CameraPath } from '@core/camera/solver';
import { lanes } from '@core/annotations';
import { NOTE_KINDS, noteName } from './notes';

export interface TimelineSel { kind: 'segment' | 'keyframe' | 'annotation' | 'webcam' | null; id: string | null }

export const TRACKS = [
  { key: 'screen', label: 'Tela', color: 'var(--track-screen)' },
  { key: 'zoom', label: 'Zoom', color: 'var(--track-zoom)' },
  { key: 'notes', label: 'Anotações', color: 'var(--track-note)' },
  { key: 'webcam', label: 'Webcam', color: 'var(--track-cam)' },
  { key: 'mic', label: 'Microfone', color: 'var(--track-mic)' },
  { key: 'system', label: 'Sistema', color: 'var(--track-sys)' },
  { key: 'music', label: 'Música', color: 'var(--track-music)' },
  { key: 'clicks', label: 'Cliques', color: '#e8eaef' },
] as const;

export class Timeline {
  pxPerSec = 60;
  sel: TimelineSel = { kind: null, id: null };
  onSelect?: () => void;
  camera: CameraPath | null = null;
  /** Source ranges to highlight on the screen track (pauses found by "Cortes"). */
  marks: Array<{ start: number; end: number }> = [];
  private peaks: Partial<Record<'mic' | 'system', Uint8Array>> = {};
  private waves: Array<{ kind: 'mic' | 'system'; canvas: HTMLCanvasElement }> = [];
  private waveFrame = 0;
  readonly el: HTMLElement;
  private heads: HTMLElement;
  private scroll: HTMLElement;
  private content: HTMLElement;
  private playhead: HTMLElement;
  private dragging = false;

  constructor(private store: EditorStore, private player: Player) {
    this.heads = h('div.tl-heads');
    this.content = h('div.tl-content');
    this.playhead = h('div.tl-playhead');
    this.scroll = h('div.tl-scroll', this.content);
    this.el = h('div.timeline', this.heads, this.scroll);
    this.scroll.addEventListener('scroll', () => this.drawWaves());
    this.scroll.addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const rect = this.scroll.getBoundingClientRect();
      const anchorT = (e.clientX - rect.left + this.scroll.scrollLeft) / this.pxPerSec;
      this.setZoom(this.pxPerSec * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
      this.scroll.scrollLeft = anchorT * this.pxPerSec - (e.clientX - rect.left);
    }, { passive: false });
  }

  setPeaks(kind: 'mic' | 'system', data: Uint8Array): void { this.peaks[kind] = data; this.render(); }

  /** Waveforms: one canvas per track, as wide as the visible part, redrawn on scroll. */
  private drawWaves(): void {
    cancelAnimationFrame(this.waveFrame);
    this.waveFrame = requestAnimationFrame(() => {
      const rec = this.store.project.manifest.recording;
      const segs = this.store.edit.segments;
      const w = this.scroll.clientWidth;
      const H = 20;
      const dpr = window.devicePixelRatio || 1;
      for (const { kind, canvas } of this.waves) {
        const data = this.peaks[kind];
        const stream = rec[kind];
        if (!data || !stream || !w) continue;
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(H * dpr);
        canvas.style.width = `${w}px`;
        const g = canvas.getContext('2d')!;
        g.scale(dpr, dpr);
        const tr = this.store.edit.audio[kind];
        g.fillStyle = getComputedStyle(this.el).getPropertyValue(kind === 'mic' ? '--track-mic' : '--track-sys');
        g.globalAlpha = tr.enabled ? 0.9 : 0.25;
        const left = this.scroll.scrollLeft;
        let acc = 0;
        for (const s of segs) {
          const D = segOutDur(s);
          const x0 = Math.max(0, Math.floor(this.x(acc) - left));
          const x1 = Math.min(w, Math.ceil(this.x(acc + D) - left));
          const at = (x: number) => projectToStream(rec.screen, stream, s.srcStart + localSrcOffset(s, (x + left) / this.pxPerSec - acc)) * 100;
          for (let x = x0, a = x < x1 ? at(x) : 0; x < x1; x++) {
            const b = at(x + 1);
            let m = 0;
            for (let i = Math.max(0, Math.floor(a)); i < Math.max(b, a + 1) && i < data.length; i++) if (data[i] > m) m = data[i];
            a = b;
            // square root: quiet speech stays visible next to loud peaks
            const y = Math.sqrt(Math.min(1, (m / 255) * tr.volume)) * H;
            if (y > 0.5) g.fillRect(x, (H - y) / 2, 1, y);
          }
          acc += D;
        }
      }
    });
  }

  fit(): void {
    const w = this.scroll.clientWidth - 24;
    const d = Math.max(1, totalOut(this.store.edit.segments));
    this.setZoom(w / d);
  }
  setZoom(px: number): void { this.pxPerSec = Math.max(4, Math.min(800, px)); this.render(); }

  private x(t: number): number { return t * this.pxPerSec; }
  private tAt(clientX: number): number {
    const r = this.scroll.getBoundingClientRect();
    return Math.max(0, (clientX - r.left + this.scroll.scrollLeft) / this.pxPerSec);
  }

  updatePlayhead(t: number): void {
    this.playhead.style.left = `${this.x(t)}px`;
    // keep the playhead visible while playing
    const px = this.x(t) - this.scroll.scrollLeft;
    if (this.player.playing && (px > this.scroll.clientWidth - 40 || px < 0)) this.scroll.scrollLeft = this.x(t) - 80;
  }

  render(): void {
    if (this.dragging) return;
    const edit = this.store.edit;
    const rec = this.store.project.manifest.recording;
    const segs = edit.segments;
    const dur = totalOut(segs);
    const width = Math.max(this.scroll.clientWidth, this.x(dur) + 120);
    const rows = lanes(edit.annotations);
    const notesH = 8 + rows.count * 20;
    this.heads.replaceChildren(...TRACKS.map((t) => h('div.tl-head', { style: t.key === 'notes' ? `height:${notesH}px` : undefined }, h('i', { style: `background:${t.color}` }), t.label)));
    this.content.replaceChildren();
    this.content.style.width = `${width}px`;

    // ruler
    const ruler = h('div.tl-ruler', { title: 'Clique ou arraste para posicionar' });
    const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s * this.pxPerSec >= 70) ?? 600;
    for (let t = 0; t <= dur + step; t += step) {
      ruler.append(h('i', { style: `left:${this.x(t)}px` }), h('span', { style: `left:${this.x(t)}px` }, fmtTime(t)));
    }
    const scrub = (e: PointerEvent) => { this.player.pause(); this.player.seek(this.tAt(e.clientX)); };
    ruler.addEventListener('pointerdown', (e) => {
      ruler.setPointerCapture(e.pointerId);
      scrub(e);
      const mv = (ev: PointerEvent) => scrub(ev);
      ruler.addEventListener('pointermove', mv);
      ruler.addEventListener('pointerup', () => ruler.removeEventListener('pointermove', mv), { once: true });
    });
    this.content.append(ruler);

    // 1. screen segments
    const tScreen = h('div.tl-track');
    let acc = 0;
    segs.forEach((s, i) => {
      const d = segOutDur(s);
      tScreen.append(this.segmentEl(s, i, acc, d));
      acc += d;
    });
    for (const m of this.marks) for (const [a, b] of this.mapRange(m.start, m.end)) tScreen.append(h('div.tl-quiet', { style: `left:${this.x(a)}px;width:${Math.max(2, this.x(b - a))}px` }));
    this.content.append(tScreen);

    // 2. zoom: automatic regions (from the solved camera path) + manual keyframes
    const tZoom = h('div.tl-track');
    if (this.camera) {
      for (const r of this.camera.regions) for (const [a, b] of this.mapRange(r.start, r.end)) {
        tZoom.append(h('div.tl-block', { style: `left:${this.x(a)}px;width:${Math.max(2, this.x(b - a))}px;background:rgba(255,158,107,.16);border:1px dashed rgba(255,158,107,.45)`, title: `Zoom automático (${r.source})` }));
      }
    }
    for (const k of edit.zoom.manual) {
      const outs = sourceToOutputs(segs, k.t).filter((o, j, a) => j === 0 || Math.abs(o - a[j - 1]) > 1e-3);
      for (const o of outs) {
        const left = o - k.transitionIn;
        const w = k.transitionIn + k.duration + k.transitionOut;
        const el = h('div.tl-kf', { class: this.sel.kind === 'keyframe' && this.sel.id === k.id ? 'sel' : '', style: `left:${this.x(left)}px;width:${Math.max(14, this.x(w))}px`, title: 'Zoom manual — arraste para mover' }, `${k.zoom.toFixed(1)}×`);
        this.dragKeyframe(el, k.id, o);
        tZoom.append(el);
      }
    }
    this.content.append(tZoom);

    // 3. annotations: overlapping ones get their own row
    const tNotes = h('div.tl-track', { style: `height:${notesH}px` });
    for (const a of edit.annotations) for (const [x0, x1] of this.mapRange(a.start, a.end)) {
      const el = h('div.tl-note', { class: this.sel.kind === 'annotation' && this.sel.id === a.id ? 'sel' : '', style: `left:${this.x(x0)}px;width:${Math.max(10, this.x(x1 - x0))}px;top:${4 + rows.lane.get(a.id)! * 20}px`, title: `${NOTE_KINDS[a.kind].label} — arraste para mover, ou as pontas para mudar a duração` },
        h('span', noteName(a)), h('div.h.l'), h('div.h.r'));
      this.dragNote(el, a.id);
      tNotes.append(el);
    }
    this.content.append(tNotes);

    // 4–7. captured streams
    const streamTrack = (stream: CapturedStream | undefined, color: string, enabled: boolean) => {
      const t = h('div.tl-track');
      if (!stream) return t;
      const a = streamToProject(rec.screen, stream, 0);
      const last = stream.intervals[stream.intervals.length - 1];
      const len = last ? last.mediaStart + (last.epochEnd - last.epochStart) / 1000 : 0;
      const b = streamToProject(rec.screen, stream, len);
      for (const [x0, x1] of this.mapRange(Math.max(0, a), b)) {
        t.append(h('div.tl-block', { style: `left:${this.x(x0)}px;width:${Math.max(2, this.x(x1 - x0))}px;background:${color};opacity:${enabled ? 0.35 : 0.12}` }));
      }
      return t;
    };
    this.waves = [];
    const wave = (kind: 'mic' | 'system', track: HTMLElement) => {
      if (!rec[kind] || !this.peaks[kind]) return;
      const canvas = h('canvas.tl-wave', { 'aria-hidden': 'true' });
      track.append(canvas);
      this.waves.push({ kind, canvas });
    };
    this.content.append(streamTrack(rec.webcam, 'var(--track-cam)', edit.webcam.enabled));
    const mic = streamTrack(rec.mic, 'var(--track-mic)', edit.audio.mic.enabled);
    // speech segments on top of the mic track
    const vad = this.store.project.vad;
    if (vad) for (const sp of vad.segments) for (const [a, b] of this.mapRange(sp.start, sp.end)) {
      mic.append(h('div.tl-block', { style: `left:${this.x(a)}px;width:${Math.max(2, this.x(b - a))}px;background:var(--track-mic);${this.peaks.mic ? 'top:25px;bottom:1px' : 'top:10px;bottom:10px'};opacity:.9`, title: 'Fala detectada' }));
    }
    wave('mic', mic);
    this.content.append(mic);
    const sys = streamTrack(rec.system, 'var(--track-sys)', edit.audio.system.enabled);
    wave('system', sys);
    this.content.append(sys);
    const tMusic = h('div.tl-track');
    if (edit.audio.music.file && edit.audio.music.enabled) {
      tMusic.append(h('div.tl-block', { style: `left:0;width:${this.x(dur)}px;background:var(--track-music);opacity:.3`, title: edit.audio.music.file }));
    }
    this.content.append(tMusic);

    // 8. clicks
    const tClicks = h('div.tl-track');
    for (const c of this.store.project.clicks) for (const o of sourceToOutputs(segs, c.t)) {
      tClicks.append(h('div.tl-block', { style: `left:${this.x(o) - 1}px;width:3px;background:${c.button === 'left' ? '#e8eaef' : c.button === 'right' ? 'var(--track-zoom)' : 'var(--track-sys)'};top:9px;bottom:9px`, title: `Clique ${c.button === 'left' ? 'esquerdo' : c.button === 'right' ? 'direito' : 'do meio'}` }));
    }
    this.content.append(tClicks);

    this.content.append(this.playhead);
    this.updatePlayhead(this.player.outT);
    this.drawWaves();
  }

  /** Map a source-time range to the output ranges it appears in. */
  private mapRange(a: number, b: number): Array<[number, number]> {
    const segs = this.store.edit.segments;
    const out: Array<[number, number]> = [];
    segs.forEach((s, i) => {
      const lo = Math.max(a, s.srcStart);
      const hi = Math.min(b, s.srcEnd);
      if (hi <= lo) return;
      const o0 = sourceToOutputs([s], lo)[0];
      const o1 = sourceToOutputs([s], hi)[0] ?? segOutDur(s);
      const base = segOutStart(segs, i);
      if (o0 !== undefined) out.push([base + o0, base + Math.max(o0, o1)]);
    });
    return out;
  }

  private segmentEl(s: Segment, i: number, start: number, d: number): HTMLElement {
    const sel = this.sel.kind === 'segment' && this.sel.id === s.id;
    const speed = s.speedEnd !== undefined ? `${s.speed}→${s.speedEnd}×` : s.speed !== 1 ? `${s.speed}×` : '';
    const el = h('div.tl-seg', { class: sel ? 'sel' : '', style: `left:${this.x(start)}px;width:${Math.max(6, this.x(d) - 2)}px`, title: `Trecho ${i + 1}: ${fmtTime(s.srcStart, true)}–${fmtTime(s.srcEnd, true)} da gravação` },
      h('span', speed), h('div.h.l'), h('div.h.r'));
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const handle = (e.target as HTMLElement).classList.contains('h') ? ((e.target as HTMLElement).classList.contains('l') ? 'start' : 'end') : null;
      this.sel = { kind: 'segment', id: s.id };
      this.onSelect?.();
      el.setPointerCapture(e.pointerId);
      this.dragging = true;
      const x0 = e.clientX;
      const srcDur = this.store.project.manifest.recording.screen.duration;
      let moved = false;
      const onMove = (ev: PointerEvent) => {
        const dx = (ev.clientX - x0) / this.pxPerSec;
        if (!moved && Math.abs(ev.clientX - x0) < 3) return;
        moved = true;
        if (handle) {
          // edge drag: output delta → source delta at the segment's speed at that edge
          const sp = handle === 'start' ? s.speed : (s.speedEnd ?? s.speed);
          const srcT = (handle === 'start' ? s.srcStart : s.srcEnd) + dx * sp;
          this.store.update((ed) => { ed.segments = trimSegment(ed.segments, i, handle, srcT, srcDur); }, true);
          const ns = this.store.edit.segments;
          el.style.left = `${this.x(segOutStart(ns, i))}px`;
          el.style.width = `${Math.max(6, this.x(segOutDur(ns[i])) - 2)}px`;
          this.player.seek(segOutStart(this.store.edit.segments, i) + (handle === 'start' ? 0 : segOutDur(this.store.edit.segments[i])));
        } else {
          el.classList.add('dragging');
          el.style.transform = `translateX(${ev.clientX - x0}px)`;
        }
      };
      const onUp = (ev: PointerEvent) => {
        el.removeEventListener('pointermove', onMove);
        this.dragging = false;
        if (handle) { this.store.commit(); this.render(); return; }
        if (!moved) { this.player.pause(); this.player.seek(this.tAt(ev.clientX)); this.render(); return; }
        // reorder: drop position → index of the segment under the pointer
        const t = this.tAt(ev.clientX);
        const segs = this.store.edit.segments;
        const to = Math.min(segs.length - 1, outputToSource(segs, Math.min(t, totalOut(segs) - 1e-3)).index);
        if (to !== i) this.store.update((ed) => { ed.segments = moveSegment(ed.segments, i, to); });
        else this.render();
      };
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onUp, { once: true });
    });
    return el;
  }

  private dragNote(el: HTMLElement, id: string): void {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const cls = (e.target as HTMLElement).classList;
      const edge = cls.contains('h') ? (cls.contains('l') ? 'start' : 'end') : null;
      this.sel = { kind: 'annotation', id };
      this.onSelect?.();
      el.setPointerCapture(e.pointerId);
      this.dragging = true;
      const src = (clientX: number) => outputToSource(this.store.edit.segments, Math.min(this.tAt(clientX), totalOut(this.store.edit.segments) - 1e-3)).srcTime;
      const from = this.store.edit.annotations.find((a) => a.id === id)!;
      const { start, end } = from;
      const grab = src(e.clientX);
      const dur = this.store.project.manifest.recording.screen.duration;
      let moved = false;
      const onMove = (ev: PointerEvent) => {
        if (!moved && Math.abs(ev.clientX - e.clientX) < 3) return;
        moved = true;
        const d = src(ev.clientX) - grab;
        let a = start; let b = end;
        if (edge === 'start') a = Math.max(0, Math.min(end - 0.1, start + d));
        else if (edge === 'end') b = Math.min(dur, Math.max(start + 0.1, end + d));
        else { a = Math.max(0, Math.min(dur - (end - start), start + d)); b = a + (end - start); }
        this.store.update((ed) => { const n = ed.annotations.find((x) => x.id === id); if (n) { n.start = a; n.end = b; } }, true);
        const [r] = this.mapRange(a, b);
        if (r) { el.style.left = `${this.x(r[0])}px`; el.style.width = `${Math.max(10, this.x(r[1] - r[0]))}px`; }
      };
      const onUp = () => { el.removeEventListener('pointermove', onMove); this.dragging = false; if (moved) this.store.commit(); this.render(); };
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onUp, { once: true });
    });
  }

  private dragKeyframe(el: HTMLElement, id: string, outCenter: number): void {
    el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.sel = { kind: 'keyframe', id };
      this.onSelect?.();
      el.setPointerCapture(e.pointerId);
      this.dragging = true;
      const x0 = e.clientX;
      const left0 = parseFloat(el.style.left);
      let moved = false;
      const onMove = (ev: PointerEvent) => {
        if (!moved && Math.abs(ev.clientX - x0) < 3) return;
        moved = true;
        el.style.left = `${left0 + ev.clientX - x0}px`;
        const out = Math.max(0, outCenter + (ev.clientX - x0) / this.pxPerSec);
        const src = outputToSource(this.store.edit.segments, Math.min(out, totalOut(this.store.edit.segments) - 1e-3)).srcTime;
        this.store.update((ed) => { const k = ed.zoom.manual.find((m) => m.id === id); if (k) k.t = src; }, true);
        this.player.seek(out);
      };
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', () => { el.removeEventListener('pointermove', onMove); this.dragging = false; if (moved) this.store.commit(); this.render(); }, { once: true });
    });
  }
}
