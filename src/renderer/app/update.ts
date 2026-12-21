/**
 * Update UI: the "Atualizações" panel in Ajustes and the notice shown in the
 * app when a new version is out. The main process does the work (updater.ts);
 * this only mirrors its state. Release notes are untrusted text: never HTML.
 */
import { h, btn, icon, fmtBytes } from './ui';
import type { UpdateState } from '@core/update/release';

type Listener = (s: UpdateState) => void;
let state: UpdateState | null = null;
const listeners = new Set<Listener>();

function publish(s: UpdateState | null): void {
  if (!s) return;
  state = s;
  for (const l of listeners) l(s);
}
void window.smoove.update.get().then(publish);
window.smoove.update.onState(publish);

export function onUpdateState(l: Listener): () => void {
  listeners.add(l);
  if (state) l(state);
  return () => listeners.delete(l);
}

const KIND: Record<UpdateState['installType'], string> = {
  installed: 'versão instalada',
  portable: 'versão portátil',
  zip: 'versão em pasta (.zip)',
  devbuild: 'build de teste (Smoove Dev)',
  dev: 'rodando pelo código-fonte',
};

function speed(bps: number): string { return `${fmtBytes(bps)}/s`; }
function date(iso: string | null): string { return iso ? new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }) : ''; }

/** Is a newer version waiting for the user (the notice should show)? */
export function hasUpdate(s: UpdateState | null): boolean {
  return !!s && !!s.latestVersion && ['available', 'downloading', 'verifying', 'ready', 'cancelled', 'download-error', 'saved'].includes(s.status);
}

/** Ajustes → Atualizações. */
export function updatePanel(opts: { autoCheck: boolean; onAutoCheck: (v: boolean) => void }): { el: HTMLElement; dispose: () => void } {
  const body = h('div', { 'data-testid': 'update-panel' });
  const auto = h('input', { type: 'checkbox', checked: opts.autoCheck, 'aria-label': 'Verificar atualizações automaticamente', onchange: () => opts.onAutoCheck(auto.checked) });

  function render(u: UpdateState): void {
    body.dataset.status = u.status;
    const busy = u.status === 'checking' || u.status === 'verifying' || u.status === 'installing';
    const checkBtn = btn(u.status === 'checking' ? 'Verificando…' : 'Verificar agora', { icon: 'refresh', cls: 'sm', disabled: busy || u.status === 'downloading', onclick: () => void window.smoove.update.check() });
    const head = h('div.row.wrap', { style: 'gap:12px;align-items:center' },
      h('div', { style: 'flex:1;min-width:200px' },
        h('div', { style: 'font-weight:600' }, `Smoove ${u.currentVersion}`),
        h('div.small.muted', KIND[u.installType] + (u.testServer ? ' · servidor de teste local' : ''))),
      checkBtn);

    const out: Array<Node | null> = [head];
    const line = (cls: string, ic: string, text: string) => h(`div.notice${cls}`, { style: 'margin-top:12px' }, icon(ic), h('span', { 'data-testid': 'update-message' }, text));
    if (u.status === 'up-to-date') out.push(h('p.small', { style: 'margin-top:12px;color:var(--accent)' }, icon('ok'), ' Você está usando a versão mais recente.'));
    if (u.status === 'no-release' || u.status === 'error') out.push(line(u.status === 'error' ? '.error' : '', u.status === 'error' ? 'warn' : 'info', u.message ?? ''));
    if (u.status === 'idle') out.push(h('p.small.muted', { style: 'margin-top:12px' }, 'Ainda não verificado nesta sessão.'));

    if (hasUpdate(u)) {
      const card = h('div.update-card', { 'data-testid': 'update-available' },
        h('div', { style: 'font-weight:600' }, `Nova versão ${u.latestVersion}`, u.publishedAt ? h('span.small.muted', { style: 'margin-left:8px;font-weight:400' }, date(u.publishedAt)) : null),
        // textContent only: the notes come from the internet
        u.notes ? h('pre.update-notes', u.notes) : h('p.small.muted', 'Veja as novidades no GitHub.'));
      if (u.message && (u.status === 'download-error' || u.status === 'cancelled' || u.status === 'ready' || u.status === 'saved' || u.status === 'available')) {
        card.append(line(u.status === 'download-error' ? '.error' : '', u.status === 'download-error' ? 'warn' : 'info', u.message));
      }
      if (u.status === 'downloading') {
        const pct = u.size ? Math.min(100, (u.received / u.size) * 100) : 0;
        const bar = h('div.progress', { style: 'margin-top:12px' }, h('div', { style: `width:${pct}%` }));
        card.append(bar, h('div.row', { style: 'margin-top:6px;justify-content:space-between' },
          h('span.small.muted', { style: 'font-variant-numeric:tabular-nums' }, `${Math.floor(pct)}% · ${fmtBytes(u.received)} de ${fmtBytes(u.size ?? 0)}${u.bytesPerSecond ? ` · ${speed(u.bytesPerSecond)}` : ''}`),
          btn('Cancelar', { icon: 'close', cls: 'sm ghost', onclick: () => void window.smoove.update.cancel() })));
      }
      if (u.status === 'verifying') card.append(h('p.small.muted', { style: 'margin-top:12px' }, 'Conferindo o arquivo (SHA-256)…'));
      if (u.status === 'installing') card.append(h('p.small.muted', { style: 'margin-top:12px' }, 'Fechando o Smoove para instalar…'));
      const actions = h('div.row.wrap', { style: 'margin-top:12px;gap:8px' });
      if (u.checkOnly) {
        actions.append(h('p.small.muted', { style: 'flex-basis:100%;margin:0 0 4px' }, u.installType === 'devbuild'
          ? 'A build de teste não se atualiza sozinha: baixe a versão nova na página de versões.'
          : 'Rodando pelo código-fonte: atualize com git pull.'));
      } else if (u.status === 'available' || u.status === 'cancelled' || u.status === 'download-error') {
        actions.append(btn(`${u.status === 'download-error' ? 'Tentar de novo' : 'Baixar atualização'}${u.size ? ` (${fmtBytes(u.size)})` : ''}`, { icon: 'download', cls: 'sm primary', onclick: () => void window.smoove.update.download() }));
      } else if (u.status === 'ready') {
        actions.append(h('span.small', { style: 'color:var(--accent);align-self:center' }, icon('ok'), ' Download conferido (SHA-256).'),
          btn(u.installType === 'zip' ? 'Salvar o .zip da nova versão' : u.installType === 'portable' ? 'Instalar e reiniciar' : 'Abrir instalador', { cls: 'sm primary', onclick: () => void window.smoove.update.install() }));
      }
      actions.append(btn('Ver no GitHub', { icon: 'external', cls: 'sm ghost', onclick: () => void window.smoove.update.openPage() }));
      card.append(actions);
      out.push(card);
    }
    out.push(h('p.small.muted', { style: 'margin-top:12px' }, explain(u)));
    body.replaceChildren(...out.filter(Boolean) as Node[]);
  }

  function explain(u: UpdateState): string {
    const base = 'Baixar e instalar só acontece quando você clica. O arquivo é conferido com a soma SHA-256 publicada na mesma versão antes de ser usado; projetos, gravações e configurações não são alterados.';
    if (u.installType === 'portable') return `${base} No portátil, a versão nova é salva ao lado da atual, que não é apagada.`;
    if (u.installType === 'installed') return `${base} O instalador ainda não tem assinatura digital; o Windows pode pedir confirmação.`;
    if (u.installType === 'zip') return `${base} Na versão em pasta, você salva o .zip novo e extrai em outra pasta.`;
    return base;
  }

  const off = onUpdateState(render);
  const el = h('div', body,
    h('div.field', { style: 'margin-top:8px' },
      h('div.label', 'Avisar quando houver versão nova'), h('label.switch', auto, h('span')),
      h('div.hint', 'Ao abrir o Smoove e a cada 6 horas, consulta a página de versões do GitHub (api.github.com). Só é enviado o pedido, com a versão do app; nenhum dado seu. Desligado, só verifica quando você clicar.')));
  if (!state) body.append(h('p.small.muted', 'Carregando…'));
  return { el, dispose: off };
}

/**
 * Notice in the app when a new version is out: a bar under the title bar
 * (until "Depois" for that version) and a quiet chip in the title bar.
 */
export function updateNotice(opts: { dismissed: () => string; dismiss: (v: string) => void; open: () => void }): { bar: HTMLElement; chip: HTMLElement } {
  const bar = h('div.update-bar', { role: 'status', hidden: true });
  const chip = h('button.update-chip', { type: 'button', hidden: true, title: 'Ver a atualização em Ajustes', onclick: () => opts.open() });
  onUpdateState((u) => {
    const show = hasUpdate(u);
    chip.hidden = !show;
    if (show) chip.replaceChildren(h('span.dot'), `Atualização ${u.latestVersion}`);
    const v = u.latestVersion ?? '';
    bar.hidden = !show || opts.dismissed() === v || u.status !== 'available';
    if (!bar.hidden) {
      bar.replaceChildren(icon('download'),
        h('span', { style: 'flex:1' }, h('b', `Smoove ${v} está disponível.`), ' Você está na versão ', u.currentVersion, '.'),
        btn(u.checkOnly ? 'Ver como atualizar' : 'Atualizar', { cls: 'sm primary', onclick: () => { opts.open(); if (!u.checkOnly) void window.smoove.update.download(); } }),
        btn('Ver novidades', { cls: 'sm ghost', onclick: () => opts.open() }),
        btn('Depois', { cls: 'sm ghost', title: 'Esconde este aviso até sair outra versão', onclick: () => { opts.dismiss(v); bar.hidden = true; } }));
    }
  });
  return { bar, chip };
}
