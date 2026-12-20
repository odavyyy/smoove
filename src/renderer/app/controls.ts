/**
 * Schema-driven inspector controls. Every control is a descriptor bound to a
 * path in the EditState, so each one is wired by construction (no dead UI).
 */
import { h, icon } from './ui';
import { getPath, setPath } from './store';

export type Control =
  | { kind: 'slider'; path: string; label: string; min: number; max: number; step?: number; unit?: string; scale?: number; hint?: string; when?: (s: any) => boolean }
  | { kind: 'toggle'; path: string; label: string; hint?: string; when?: (s: any) => boolean }
  | { kind: 'select'; path: string; label: string; options: Array<[string, string]>; hint?: string; when?: (s: any) => boolean }
  | { kind: 'segmented'; path: string; label: string; options: Array<[string, string]>; when?: (s: any) => boolean }
  | { kind: 'color'; path: string; label: string; when?: (s: any) => boolean }
  | { kind: 'custom'; label?: string; render: (ctx: Binding) => HTMLElement; when?: (s: any) => boolean };

export interface Section {
  title: string;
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

function switchEl(checked: boolean, onchange: (v: boolean) => void, label: string): HTMLElement {
  const input = h('input', { type: 'checkbox', checked, 'aria-label': label, onchange: () => onchange(input.checked) });
  return h('label.switch', input, h('span'));
}

function fillPct(r: HTMLInputElement): void {
  const p = ((Number(r.value) - Number(r.min)) / (Number(r.max) - Number(r.min))) * 100;
  r.style.setProperty('--fill', `${p}%`);
}

function sliderEl(c: Extract<Control, { kind: 'slider' }>, b: Binding): HTMLElement {
  const scale = c.scale ?? 1;
  const v = Number(getPath(b.state(), c.path)) * scale;
  const step = c.step ?? (c.max - c.min) / 100;
  const decimals = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
  const range = h('input', { type: 'range', min: c.min, max: c.max, step, value: String(v), 'aria-label': c.label });
  const num = h('input', { type: 'number', min: c.min, max: c.max, step, value: v.toFixed(decimals), 'aria-label': `${c.label} (valor)` });
  fillPct(range);
  range.addEventListener('input', () => { fillPct(range); num.value = Number(range.value).toFixed(decimals); b.set(c.path, Number(range.value) / scale, true); });
  range.addEventListener('change', () => b.commit());
  num.addEventListener('change', () => {
    const x = Math.min(c.max * 4, Math.max(c.min, Number(num.value)));
    if (!isFinite(x)) return;
    range.value = String(x); fillPct(range);
    b.set(c.path, x / scale, false);
  });
  const wrap = h('div.slider', range, num);
  if (c.unit) num.title = c.unit;
  return wrap;
}

export function renderControl(c: Control, b: Binding): HTMLElement | null {
  if (c.when && !c.when(b.state())) return null;
  let input: HTMLElement;
  switch (c.kind) {
    case 'slider': input = sliderEl(c, b); break;
    case 'toggle': input = h('div.row', switchEl(!!getPath(b.state(), c.path), (v) => b.set(c.path, v), c.label)); break;
    case 'select': {
      const cur = String(getPath(b.state(), c.path));
      const s = h('select', { 'aria-label': c.label, onchange: () => b.set(c.path, s.value) }, ...c.options.map(([v, l]) => h('option', { value: v, selected: v === cur }, l)));
      input = s; break;
    }
    case 'segmented': {
      const cur = String(getPath(b.state(), c.path));
      input = h('div.btn-group', { role: 'group', 'aria-label': c.label }, ...c.options.map(([v, l]) =>
        h('button.btn.sm', { type: 'button', 'aria-pressed': String(v === cur), onclick: () => b.set(c.path, v) }, l)));
      break;
    }
    case 'color': {
      const cur = String(getPath(b.state(), c.path));
      const code = h('code', cur);
      const ci = h('input', { type: 'color', value: cur.slice(0, 7), 'aria-label': c.label });
      ci.addEventListener('input', () => { code.textContent = ci.value; b.set(c.path, ci.value, true); });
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
  if ('hint' in c && c.hint) field.append(h('div.hint', c.hint));
  return field;
}

export function renderSections(sections: Section[], b: Binding, collapsedState: Map<string, boolean>): HTMLElement {
  const root = h('div');
  for (const s of sections) {
    if (s.when && !s.when(b.state())) continue;
    const on = s.toggle ? !!getPath(b.state(), s.toggle) : true;
    const collapsed = collapsedState.get(s.title) ?? !!s.collapsed;
    const sec = h('section.section', { class: [collapsed ? 'collapsed' : '', on ? '' : 'off'].join(' ') });
    const chevron = h('button.btn.ghost.sm.icon-only', { type: 'button', 'aria-label': collapsed ? `Expandir ${s.title}` : `Recolher ${s.title}`, 'aria-expanded': String(!collapsed) }, icon(collapsed ? 'right' : 'down'));
    chevron.addEventListener('click', () => { collapsedState.set(s.title, !collapsed); b.commit(); });
    const head = h('div.section-head', chevron, h('h3', s.title));
    if (s.toggle) head.append(switchEl(on, (v) => b.set(s.toggle!, v), s.title));
    sec.append(head);
    const body = h('div.section-body.stack');
    const note = s.note?.(b.state());
    if (note) body.append(h('div.notice', icon('info'), h('div', note)));
    for (const c of s.controls) { const el = renderControl(c, b); if (el) body.append(el); }
    sec.append(body);
    root.append(sec);
  }
  return root;
}

/** Binding over a plain object (used for settings forms). */
export function objectBinding(obj: () => any, onChange: (path: string, v: unknown, live: boolean) => void, onCommit: () => void): Binding {
  return { state: obj, set: (p, v, live = false) => { setPath(obj(), p, v); onChange(p, v, live); }, commit: onCommit };
}
