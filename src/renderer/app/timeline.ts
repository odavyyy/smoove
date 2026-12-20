/**
 * Multi-track timeline in OUTPUT time. Screen segments can be selected,
 * trimmed (edge drag), reordered (drag) and split; other tracks show where
 * each captured stream, speech, clicks and zooms fall after the edit.
 */
import { h, fmtTime } from './ui';
import type { EditorStore } from './store';
import type { Player } from './player';
import { segOutDur, segOutStart, sourceToOutputs, totalOut, trimSegment, moveSegment, outputToSource } from '@core/time/timeline';
import { streamToProject } from '@core/time/clock';
import type { CapturedStream, Segment } from '@shared/project';
import type { CameraPath } from '@core/camera/solver';

export interface TimelineSel { kind: 'segment' | 'keyframe' | null; id: string | null }

export const TRACKS = [
  { key: 'screen', label: 'Tela', color: 'var(--track-screen)' },
  { key: 'zoom', label: 'Zoom', color: 'var(--track-zoom)' },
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
    this.scroll.addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const rect = this.scroll.getBoundingClientRect();
      const anchorT = (e.clientX - rect.left + this.scroll.scrollLeft) / this.pxPerSec;
      this.setZoom(this.pxPerSec * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
      this.scroll.scrollLeft = anchorT * this.pxPerSec - (e.clientX - rect.left);
    }, { passive: false });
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
    this.heads.replaceChildren(...TRACKS.map((t) => h('div.tl-head', h('i', { style: `background:${t.color}` }), t.label)));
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

    // 3–6. captured streams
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
    this.content.append(streamTrack(rec.webcam, 'var(--track-cam)', edit.webcam.enabled));
    const mic = streamTrack(rec.mic, 'var(--track-mic)', edit.audio.mic.enabled);
    // speech segments on top of the mic track
    const vad = this.store.project.vad;
    if (vad) for (const sp of vad.segments) for (const [a, b] of this.mapRange(sp.start, sp.end)) {
      mic.append(h('div.tl-block', { style: `left:${this.x(a)}px;width:${Math.max(2, this.x(b - a))}px;background:var(--track-mic);top:10px;bottom:10px;opacity:.9`, title: 'Fala detectada' }));
    }
    this.content.append(mic);
    this.content.append(streamTrack(rec.system, 'var(--track-sys)', edit.audio.system.enabled));
    const tMusic = h('div.tl-track');
    if (edit.audio.music.file && edit.audio.music.enabled) {
      tMusic.append(h('div.tl-block', { style: `left:0;width:${this.x(dur)}px;background:var(--track-music);opacity:.3`, title: edit.audio.music.file }));
    }
    this.content.append(tMusic);

    // 7. clicks
    const tClicks = h('div.tl-track');
    for (const c of this.store.project.clicks) for (const o of sourceToOutputs(segs, c.t)) {
      tClicks.append(h('div.tl-block', { style: `left:${this.x(o) - 1}px;width:3px;background:${c.button === 'left' ? '#e8eaef' : c.button === 'right' ? 'var(--track-zoom)' : 'var(--track-sys)'};top:9px;bottom:9px`, title: `Clique ${c.button === 'left' ? 'esquerdo' : c.button === 'right' ? 'direito' : 'do meio'}` }));
    }
    this.content.append(tClicks);

    this.content.append(this.playhead);
    this.updatePlayhead(this.player.outT);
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
