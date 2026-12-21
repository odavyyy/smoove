import './styles.css';
import { BRANDING } from '@shared/branding';
import { h, icon, toast, errorText } from './ui';
import { EditorStore } from './store';
import { homeView } from './views/home';
import { recordView } from './views/record';
import { editorView } from './views/editor';
import { exportView } from './views/export';
import { settingsView, openUpdates } from './views/settings';
import { updateNotice } from './update';

export type Route = 'home' | 'record' | 'editor' | 'export' | 'settings';

export interface View { el: HTMLElement; dispose?: () => void; onHotkey?: (a: string) => boolean }

export interface AppCtx {
  store: EditorStore | null;
  go: (r: Route) => void;
  openProject: (dir: string, then?: Route) => Promise<void>;
  setCrumb: (text: string) => void;
  /** true while recording: navigation is locked to the record view */
  busy: boolean;
}

const root = document.getElementById('app')!;
document.documentElement.style.setProperty('--accent', BRANDING.colors.accent);
document.documentElement.style.setProperty('--record', BRANDING.colors.record);
document.title = BRANDING.productName;

const crumb = h('span.crumb');
const brand = h('div.brand', h('span.brand-mark'), BRANDING.productName);
const titlebar = h('header.titlebar', brand, crumb, h('div.spacer'));
void window.smoove.app.info().then((i: { devBuild?: boolean }) => {
  if (!i.devBuild) return;
  brand.append(h('span.pill', { style: 'margin-left:8px', title: 'Build de teste com log detalhado' }, 'Dev'));
  document.title = `${BRANDING.productName} Dev`;
}).catch(() => { /* shell still works */ });
const NAV: Array<[Route, string, string]> = [['home', 'home', 'Início'], ['record', 'record', 'Gravar'], ['editor', 'editor', 'Editor'], ['export', 'export', 'Exportar'], ['settings', 'settings', 'Ajustes']];
const navButtons = new Map<Route, HTMLButtonElement>();
const rail = h('nav.rail', { 'aria-label': 'Navegação' });
for (const [r, ic, label] of NAV) {
  if (r === 'settings') rail.append(h('div.grow'));
  const b = h('button', { type: 'button', onclick: () => ctx.go(r) }, icon(ic), label);
  navButtons.set(r, b);
  rail.append(b);
}
const viewHost = h('main.view');
let dismissedUpdate = '';
void window.smoove.settings.get().then((st: { updates?: { dismissed?: string } }) => { dismissedUpdate = st.updates?.dismissed ?? ''; }).catch(() => { /* default */ });
const notice = updateNotice({
  dismissed: () => dismissedUpdate,
  dismiss: (v) => { dismissedUpdate = v; void window.smoove.settings.update({ updates: { dismissed: v } }); },
  open: () => { if (!ctx.busy) openUpdates(ctx); },
});
titlebar.append(notice.chip);
root.append(h('div.app', titlebar, rail, h('div.main-col', notice.bar, viewHost)));

let current: View | null = null;
let route: Route = 'home';

const ctx: AppCtx = {
  store: null,
  busy: false,
  setCrumb: (t) => { crumb.textContent = t ? `/ ${t}` : ''; },
  go(r) {
    if (ctx.busy && r !== 'record') { toast('Termine ou cancele a gravação antes de sair desta tela.'); return; }
    if ((r === 'editor' || r === 'export') && !ctx.store) { toast('Abra ou grave um projeto primeiro.'); return; }
    route = r;
    current?.dispose?.();
    viewHost.replaceChildren();
    viewHost.scrollTop = 0;
    ctx.setCrumb(ctx.store && (r === 'editor' || r === 'export') ? ctx.store.project.manifest.name : '');
    const make = { home: homeView, record: recordView, editor: editorView, export: exportView, settings: settingsView }[r];
    current = make(ctx);
    viewHost.append(current.el);
    for (const [k, b] of navButtons) {
      b.toggleAttribute('aria-current', k === r);
      if (k === r) b.setAttribute('aria-current', 'page');
      b.disabled = (k === 'editor' || k === 'export') && !ctx.store;
    }
  },
  async openProject(dir, then = 'editor') {
    try {
      await ctx.store?.flush();
      const { project, urls } = await window.smoove.projects.load(dir);
      ctx.store = new EditorStore(project, urls);
      ctx.go(then);
    } catch (e) { toast(`Não foi possível abrir o projeto: ${errorText(e)}`, 'error'); }
  },
};

window.smoove.rec.onHotkey((a) => { if (!current?.onHotkey?.(a) && a === 'toggleRecord' && route !== 'record') { ctx.go('record'); setTimeout(() => current?.onHotkey?.(a), 50); } });
window.addEventListener('beforeunload', () => { void ctx.store?.flush(); });
window.addEventListener('unhandledrejection', (e) => { console.error(e.reason); });
ctx.go('home');
