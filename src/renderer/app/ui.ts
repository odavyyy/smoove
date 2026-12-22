/** Tiny DOM toolkit: element builder, icons, toasts, dialogs, formatters. */
import {
  createElement, Home, Circle, Film, Upload, Settings, Play, Pause, SkipBack, SkipForward, Undo2, Redo2, Scissors, Trash2,
  ZoomIn, ZoomOut, MousePointer2, Camera, Mic, Volume2, Sparkles, Image, Monitor, AppWindow, SquareDashed, Plus, Folder,
  AlertTriangle, CheckCircle2, X, ChevronDown, ChevronLeft, ChevronRight, Gauge, Music, RefreshCw, FileDown, FileUp, Copy,
  ExternalLink, Square, Keyboard, Cpu, Crosshair, Info, Pencil, Lock, Speaker, Download, Type, MoveUpRight, Focus, EyeOff, Shapes, type IconNode,
} from 'lucide';

const ICONS: Record<string, IconNode> = {
  home: Home, record: Circle, editor: Film, export: Upload, settings: Settings, play: Play, pause: Pause, back: SkipBack, fwd: SkipForward,
  undo: Undo2, redo: Redo2, split: Scissors, trash: Trash2, zoomIn: ZoomIn, zoomOut: ZoomOut, cursor: MousePointer2, camera: Camera,
  mic: Mic, volume: Volume2, effects: Sparkles, canvas: Image, monitor: Monitor, window: AppWindow, region: SquareDashed, plus: Plus,
  folder: Folder, warn: AlertTriangle, ok: CheckCircle2, close: X, down: ChevronDown, left: ChevronLeft, right: ChevronRight,
  speed: Gauge, music: Music, refresh: RefreshCw, fileDown: FileDown, fileUp: FileUp, copy: Copy, external: ExternalLink, stop: Square,
  keyboard: Keyboard, cpu: Cpu, crosshair: Crosshair, info: Info, edit: Pencil, lock: Lock, speaker: Speaker, download: Download,
  text: Type, arrow: MoveUpRight, spotlight: Focus, hide: EyeOff, shapes: Shapes,
};

export function icon(name: keyof typeof ICONS | string): SVGElement {
  const el = createElement(ICONS[name] ?? Info) as SVGElement;
  el.classList.add('icon');
  el.setAttribute('aria-hidden', 'true');
  return el;
}

type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, unknown> & { class?: string; style?: string; dataset?: Record<string, string> };

/** h('button.btn.primary', { onclick }, 'Label') */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K | `${K}.${string}` | `${K}#${string}`, attrs?: Attrs | Child, ...children: Child[]): HTMLElementTagNameMap[K] {
  const [base, ...cls] = tag.split('.');
  const [name, id] = base.split('#');
  const el = document.createElement(name) as HTMLElementTagNameMap[K];
  if (id) el.id = id;
  if (cls.length) el.className = cls.join(' ');
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node)) children.unshift(attrs as Child);
  else if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = [el.className, v].filter(Boolean).join(' ');
      else if (k === 'style') el.setAttribute('style', String(v));
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
      else if (k in el && typeof v !== 'string') (el as unknown as Record<string, unknown>)[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

export function btn(label: string | null, opts: { icon?: string; cls?: string; title?: string; onclick?: (e: MouseEvent) => void; disabled?: boolean; kbd?: string } = {}): HTMLButtonElement {
  const b = h('button.btn', { class: opts.cls, title: opts.title ?? (label ? undefined : undefined), 'aria-label': label ? undefined : opts.title, onclick: opts.onclick, disabled: opts.disabled, type: 'button' });
  if (opts.icon) b.append(icon(opts.icon));
  if (label) b.append(label);
  if (!label) b.classList.add('icon-only');
  if (opts.kbd) b.title = `${opts.title ?? label ?? ''} (${opts.kbd})`;
  return b;
}

export function clear(el: Element): void { while (el.firstChild) el.firstChild.remove(); }

// ---------------------------------------------------------------- toasts
let toastHost: HTMLElement | null = null;
export function toast(msg: string, kind: 'info' | 'ok' | 'error' = 'info', ms = kind === 'error' ? 8000 : 3500): void {
  if (!toastHost) { toastHost = h('div.toasts', { role: 'status', 'aria-live': 'polite' }); document.body.append(toastHost); }
  const t = h('div.toast', { class: kind }, icon(kind === 'error' ? 'warn' : kind === 'ok' ? 'ok' : 'info'), h('div', msg));
  toastHost.append(t);
  setTimeout(() => t.remove(), ms);
}
export function errorText(e: unknown): string {
  const m = (e as Error)?.message ?? String(e);
  // strip Electron's "Error invoking remote method 'x': Error: " prefix
  return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

// ---------------------------------------------------------------- dialogs
export function confirmDialog(title: string, body: string, ok = 'Confirmar', danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    const d = h('dialog');
    const done = (v: boolean) => { d.close(); d.remove(); resolve(v); };
    d.append(
      h('div.dlg-body', h('h3', title), h('p.muted', body)),
      h('div.dlg-foot', btn('Cancelar', { cls: 'ghost', onclick: () => done(false) }), btn(ok, { cls: danger ? 'danger' : 'primary', onclick: () => done(true) })),
    );
    d.addEventListener('cancel', () => done(false));
    document.body.append(d);
    d.showModal();
  });
}
export function promptDialog(title: string, value: string, ok = 'Salvar', help?: string): Promise<string | null> {
  return new Promise((resolve) => {
    const d = h('dialog');
    const input = h('input', { type: 'text', value, maxlength: 80, 'aria-label': title });
    const done = (v: string | null) => { d.close(); d.remove(); resolve(v); };
    const form = h('form', { onsubmit: (e: Event) => { e.preventDefault(); done(input.value.trim() || null); } },
      h('div.dlg-body', h('h3', title), help ? h('p.small.muted', { style: 'margin:0 0 10px' }, help) : null, input),
      h('div.dlg-foot', btn('Cancelar', { cls: 'ghost', onclick: () => done(null) }), h('button.btn.primary', { type: 'submit' }, ok)));
    d.append(form);
    d.addEventListener('cancel', () => done(null));
    document.body.append(d);
    d.showModal();
    input.select();
  });
}

// ---------------------------------------------------------------- formatting
export function fmtTime(s: number, frames = false, fps = 30): string {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const base = `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  if (!frames) return base;
  return `${base}.${String(Math.floor((s % 1) * fps)).padStart(2, '0')}`;
}
export function fmtBytes(b: number): string {
  if (b < 1024) return `${b} B`;
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(0)} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  return `${(b / 1024 ** 3).toFixed(2)} GB`;
}
export function fmtDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}
