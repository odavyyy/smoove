/**
 * Schema-driven inspector controls. Every control is a descriptor bound to a
 * path in the EditState, so each one is wired by construction (no dead UI).
 */
import { h, icon } from './ui';
import { getPath, setPath } from './store';

export type Control =
  | { kind: 'slider'; path: string; label: string; min: number; max: number; step?: number; unit?: string; scale?: number; hint?: string; when?: (s: any) => boolean }
  | { kind: 'toggle'; path: string; label: string; hint?: string; when?: (s: any) => boolean }
  /** describe: what each option does; the text for the selected one is shown under the control. */
  | { kind: 'select'; path: string; label: string; options: Array<[string, string]>; hint?: string; describe?: Record<string, string>; /** Runs after the user picks an option (the new value is already in the state). */ onpick?: (s: any) => void; when?: (s: any) => boolean }
  | { kind: 'segmented'; path: string; label: string; options: Array<[string, string]>; hint?: string; describe?: Record<string, string>; when?: (s: any) => boolean }
  | { kind: 'color'; path: string; label: string; hint?: string; when?: (s: any) => boolean }
  | { kind: 'custom'; label?: string; hint?: string; render: (ctx: Binding) => HTMLElement; when?: (s: any) => boolean };

export interface Section {
  title: string;
  /** One or two sentences under the header: what this section does. */
  intro?: string;
  /** Path of a boolean that turns the whole section on/off (shown as a switch in the header). */
  toggle?: string;
  collapsed?: boolean;
  when?: (s: any) => boolean;
  note?: (s: any) => string | null;
  controls: Control[];
}

export interface Binding {
  state: () => any;
  /** live=true while dragging; false on commit. */
  set: (path: string, v: unknown, live?: boolean) => void;
  commit: () => void;
}

/** Re-reads values from the state into controls that are already on screen. */
export type Syncs = Array<() => void>;

function switchEl(checked: boolean, onchange: (v: boolean) => void, label: string): HTMLElement {
  const input = h('input', { type: 'checkbox', checked, 'aria-label': label, onchange: () => onchange(input.checked) });
  return h('label.switch', input, h('span'));
}

function fillPct(r: HTMLInputElement): void {
  const p = ((Number(r.value) - Number(r.min)) / (Number(r.max) - Number(r.min))) * 100;
  r.style.setProperty('--fill', `${p}%`);
}

function sliderEl(c: Extract<Control, { kind: 'slider' }>, b: Binding, syncs: Syncs): HTMLElement {
  const scale = c.scale ?? 1;
  const current = () => Number(getPath(b.state(), c.path)) * scale;
  const v = current();
  const step = c.step ?? (c.max - c.min) / 100;
  const decimals = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
  const range = h('input', { type: 'range', min: c.min, max: c.max, step, value: String(v), 'aria-label': c.label });
  const num = h('input', { type: 'number', min: c.min, max: c.max, step, value: v.toFixed(decimals), 'aria-label': `${c.label} (valor)` });
  fillPct(range);
  const show = (x: number) => { range.value = String(x); fillPct(range); num.value = x.toFixed(decimals); };
  syncs.push(() => show(current()));
  // typing may go past the slider, except in percentages (150% opacity means nothing)
  const typedMax = c.unit === '%' || c.unit === '°' ? c.max : c.max * 4;
  range.addEventListener('input', () => { fillPct(range); num.value = Number(range.value).toFixed(decimals); b.set(c.path, Number(range.value) / scale, true); });
  range.addEventListener('change', () => b.commit());
  num.addEventListener('change', () => {
    const typed = num.value.trim() === '' ? NaN : Number(num.value);
    if (!isFinite(typed)) { show(current()); return; }
    const x = Math.min(typedMax, Math.max(c.min, typed));
    show(x);
    b.set(c.path, x / scale, false);
  });
  const wrap = h('div.slider', range, num);
  if (c.unit) num.title = c.unit;
  return wrap;
}

/** '#rrggbb' for the picker + the alpha the picker cannot show. */
export function splitColor(col: string): { hex: string; alpha: number } {
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+))?\s*\)$/i.exec(col);
  if (m) return { hex: '#' + [m[1], m[2], m[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join(''), alpha: m[4] === undefined ? 1 : Number(m[4]) };
  return { hex: col.slice(0, 7), alpha: 1 };
}
export function joinColor(hex: string, alpha: number): string {
  if (alpha >= 1) return hex;
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${alpha})`;
}

export function renderControl(c: Control, b: Binding, syncs: Syncs = []): HTMLElement | null {
  if (c.when && !c.when(b.state())) return null;
  let input: HTMLElement;
  // description of the selected option (select / segmented), kept in sync on change
  const describe = 'describe' in c ? c.describe : undefined;
  const desc = describe ? h('div.hint.option-desc', { 'aria-live': 'polite' }) : null;
  const setDesc = (v: string) => { if (desc) desc.textContent = describe?.[v] ?? ''; };
  if (describe && 'path' in c) setDesc(String(getPath(b.state(), c.path)));
  switch (c.kind) {
    case 'slider': input = sliderEl(c, b, syncs); break;
    case 'toggle': {
      const sw = switchEl(!!getPath(b.state(), c.path), (v) => b.set(c.path, v), c.label);
      syncs.push(() => { sw.querySelector('input')!.checked = !!getPath(b.state(), c.path); });
      input = h('div.row', sw); break;
    }
    case 'select': {
      const cur = String(getPath(b.state(), c.path));
      const s = h('select', { 'aria-label': c.label, onchange: () => { setDesc(s.value); b.set(c.path, s.value); c.onpick?.(b.state()); } }, ...c.options.map(([v, l]) => h('option', { value: v, selected: v === cur }, l)));
      syncs.push(() => { s.value = String(getPath(b.state(), c.path)); setDesc(s.value); });
      input = s; break;
    }
    case 'segmented': {
      const cur = String(getPath(b.state(), c.path));
      input = h('div.btn-group', { role: 'group', 'aria-label': c.label }, ...c.options.map(([v, l]) =>
        h('button.btn.sm', { type: 'button', 'aria-pressed': String(v === cur), title: c.describe?.[v] ?? '', onclick: (e: Event) => {
          for (const x of (e.currentTarget as HTMLElement).parentElement!.children) x.setAttribute('aria-pressed', String(x === e.currentTarget));
          setDesc(v); b.set(c.path, v);
        } }, l)));
      const group = input;
      syncs.push(() => { const now = String(getPath(b.state(), c.path)); c.options.forEach(([v], i) => group.children[i].setAttribute('aria-pressed', String(v === now))); setDesc(now); });
      break;
    }
    case 'color': {
      const read = () => splitColor(String(getPath(b.state(), c.path)));
      const code = h('code', read().hex);
      const ci = h('input', { type: 'color', value: read().hex, 'aria-label': c.label });
      ci.addEventListener('input', () => { code.textContent = ci.value; b.set(c.path, joinColor(ci.value, read().alpha), true); });
      syncs.push(() => { ci.value = read().hex; code.textContent = read().hex; });
      ci.addEventListener('change', () => b.commit());
      input = h('div.color', ci, code); break;
    }
    case 'custom': {
      const el = c.render(b);
      if (!c.label) return el;
      input = el; break;
    }
  }
  const field = h('div.field', h('div.label', c.label ?? ''), input);
  if (desc) field.append(desc);
  if ('hint' in c && c.hint) field.append(h('div.hint', c.hint));
  return field;
}

/** `scope` keeps the open/closed state of equal titles in different panels apart. */
export function renderSections(sections: Section[], b: Binding, collapsedState: Map<string, boolean>, syncs: Syncs = [], scope = ''): HTMLElement {
  const root = h('div');
  for (const s of sections) {
    if (s.when && !s.when(b.state())) continue;
    const on = s.toggle ? !!getPath(b.state(), s.toggle) : true;
    const key = `${scope}/${s.title}`;
    const collapsed = collapsedState.get(key) ?? !!s.collapsed;
    const sec = h('section.section', { class: [collapsed ? 'collapsed' : '', on ? '' : 'off'].join(' ') });
    // open/close is view state, not an edit: it changes the DOM here and never goes through the store
    const chevron = h('button.btn.ghost.sm.icon-only', { type: 'button' });
    const setCollapsed = (c: boolean) => {
      collapsedState.set(key, c);
      sec.classList.toggle('collapsed', c);
      chevron.setAttribute('aria-label', `${c ? 'Expandir' : 'Recolher'} ${s.title}`);
      chevron.setAttribute('aria-expanded', String(!c));
      chevron.replaceChildren(icon(c ? 'right' : 'down'));
    };
    setCollapsed(collapsed);
    const flip = () => setCollapsed(!sec.classList.contains('collapsed'));
    chevron.addEventListener('click', flip);
    const head = h('div.section-head', chevron, h('h3', { onclick: flip }, s.title));
    // turning a section on shows its options right away
    if (s.toggle) head.append(switchEl(on, (v) => { if (v) setCollapsed(false); b.set(s.toggle!, v); }, s.title));
    sec.append(head);
    const body = h('div.section-body.stack');
    if (s.intro) body.append(h('p.section-intro', s.intro));
    const note = s.note?.(b.state());
    if (note) body.append(h('div.notice', icon('info'), h('div', note)));
    for (const c of s.controls) { const el = renderControl(c, b, syncs); if (el) body.append(el); }
    sec.append(body);
    root.append(sec);
  }
  return root;
}

/** Binding over a plain object (used for settings forms). */
export function objectBinding(obj: () => any, onChange: (path: string, v: unknown, live: boolean) => void, onCommit: () => void): Binding {
  return { state: obj, set: (p, v, live = false) => { setPath(obj(), p, v); onChange(p, v, live); }, commit: onCommit };
}
