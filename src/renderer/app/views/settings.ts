import { h, btn, icon, toast, errorText, promptDialog, confirmDialog } from '../ui';
import type { AppCtx, View } from '../main';
import { BRANDING } from '@shared/branding';
import type { Preset } from '@core/project/presets';
import { updatePanel } from '../update';
import { QUALITY_OPTIONS } from '@core/preview/quality';

let focusUpdates = false;
/** Opens Ajustes scrolled to Atualizações (used by the in-app update notice). */
export function openUpdates(ctx: AppCtx): void { focusUpdates = true; ctx.go('settings'); }

interface EncRow { id: string; codec: string; label: string; vendor: string; hardware: boolean; compiled: boolean; works: boolean; tenBit: boolean; ms: number; reason?: string }

/** KeyboardEvent → Electron accelerator. */
function accelerator(e: KeyboardEvent): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null;
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('CommandOrControl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  let k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  if (/^F\d{1,2}$/.test(k) || /^[A-Z0-9]$/.test(k)) { /* ok */ } else if (k === ' ') k = 'Space'; else if (!['Home', 'End', 'PageUp', 'PageDown', 'Insert', 'Delete'].includes(k)) return null;
  if (!parts.length && !/^F\d{1,2}$/.test(k)) return null; // global shortcuts need a modifier
  parts.push(k);
  return parts.join('+');
}
const pretty = (a: string) => a.replace('CommandOrControl', 'Ctrl');

export function settingsView(ctx: AppCtx): View {
  const el = h('div.page');
  let s: any;
  let info: any;

  async function update(patch: unknown): Promise<void> {
    try {
      const r = await window.smoove.settings.update(patch);
      s = r.settings;
      if (r.hotkeyFailures.length) toast(`Atalho em uso por outro programa: ${r.hotkeyFailures.map(pretty).join(', ')}`, 'error');
    } catch (e) { toast(errorText(e), 'error'); }
  }

  const section = (title: string, ...kids: Array<Node | null>) => h('section.surface', { style: 'padding:20px;margin-bottom:16px' }, h('h3', { style: 'font-size:14px;margin-bottom:14px' }, title), ...kids);
  const field = (label: string, ...kids: Array<Node | null>) => h('div.field', { style: 'margin-bottom:8px' }, h('div.label', label), h('div.row', ...kids));

  function general(): HTMLElement {
    const pathText = (p: string, fallback: string) => h('span', { style: 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', title: p || fallback }, p || fallback);
    const ff = info.ffmpeg as { path: string; version: string; source: string } | null;
    return section('Geral',
      field('Pasta dos projetos', pathText(s.projectsRoot, info.projectsRoot), btn('Alterar', { cls: 'sm', onclick: async () => { const f = await window.smoove.files.pick('folder'); if (f) { await update({ projectsRoot: f.path }); refresh(); } } })),
      field('Pasta de exportação', pathText(s.exportFolder, 'Vídeos do usuário'), btn('Alterar', { cls: 'sm', onclick: async () => { const f = await window.smoove.files.pick('folder'); if (f) { await update({ exportFolder: f.path }); refresh(); } } })),
      field('FFmpeg', pathText(ff ? `${ff.path} (${ff.version}, ${ff.source})` : '', 'não encontrado'),
        btn('Escolher', { cls: 'sm', onclick: async () => {
          const f = await window.smoove.files.pick('ffmpeg');
          if (!f) return;
          const v = await window.smoove.ffmpeg.validate(f.path);
          if (!v) { toast('Esse arquivo não respondeu como FFmpeg.', 'error'); return; }
          await update({ ffmpegPath: f.path });
          toast(`FFmpeg ${v} configurado. Refaça o teste de encoders.`, 'ok');
          refresh();
        } }),
        s.ffmpegPath ? btn('Usar o incluído', { cls: 'sm ghost', onclick: async () => { await update({ ffmpegPath: '' }); refresh(); } }) : null),
      field('Backend de captura', (() => {
        const sel = h('select', { style: 'max-width:280px' }, ...[['auto', 'Automático'], ['ddagrab', 'Desktop Duplication (GPU)'], ['gdigrab', 'GDI (compatibilidade)']].map(([v, l]) => h('option', { value: v, selected: v === s.recording.captureBackend }, l)));
        sel.addEventListener('change', () => void update({ recording: { captureBackend: sel.value } }));
        return sel;
      })()),
    );
  }

  function performance(): HTMLElement {
    const quality = h('select', { 'aria-label': 'Qualidade da prévia', style: 'max-width:280px' }, ...QUALITY_OPTIONS.map(([v, l]) => h('option', { value: v, selected: v === s.preview.quality }, l)));
    quality.addEventListener('change', () => void update({ preview: { quality: quality.value } }));
    const t = h('input', { type: 'checkbox', 'aria-label': 'Usar a placa de vídeo', disabled: true, checked: s.gpu.enabled });
    const found = h('span.small.muted', 'Procurando a placa de vídeo…');
    const pending = h('div');
    const show = async () => {
      const g = await window.smoove.app.gpu();
      t.disabled = !g.compatible;
      t.checked = g.enabled && g.compatible;
      found.textContent = g.compatible ? g.name || 'Placa de vídeo encontrada' : g.name ? `${g.name}: não respondeu. Atualize o driver. Por enquanto o Smoove usa o processador.` : 'Nenhuma placa de vídeo compatível. O Smoove usa o processador.';
      pending.replaceChildren(...(g.compatible && g.enabled !== g.active ? [h('div.notice', { style: 'margin-top:8px' }, icon('info'),
        h('div', { style: 'flex:1' }, g.canRestart ? 'Reinicie o Smoove para aplicar.' : 'Feche e abra o Smoove de novo para aplicar.'),
        btn(g.canRestart ? 'Reiniciar agora' : 'Fechar agora', { cls: 'sm', onclick: async () => { try { await ctx.store?.flush(); await window.smoove.app.restart(); } catch (e) { toast(errorText(e), 'error'); } } }))] : []));
    };
    t.addEventListener('change', () => void update({ gpu: { enabled: t.checked } }).then(show));
    void show().catch((e) => { found.textContent = errorText(e); });
    return section('Desempenho',
      field('Usar a placa de vídeo', h('label.switch', t, h('span')), found),
      h('p.small.muted', 'Ligado, a placa desenha a prévia e acelera a gravação e a exportação. Desligue só se ela der problema: sem ela tudo fica mais lento, principalmente a câmera 3D.'),
      pending,
      field('Qualidade da prévia', quality),
      h('p.small.muted', { style: 'margin-bottom:0' }, 'Vale só enquanto o vídeo toca no editor. No automático, ela diminui sozinha se o computador não acompanhar. O vídeo exportado sai sempre com a qualidade total.'));
  }

  function hotkeys(): HTMLElement {
    const row = (key: 'toggleRecord' | 'togglePause' | 'cancel', label: string) => {
      const b = h('button.btn.sm', { type: 'button', style: 'min-width:180px;font-family:var(--mono)' }, pretty(s.hotkeys[key]) || 'Nenhum');
      b.addEventListener('click', () => {
        b.textContent = 'Pressione as teclas…';
        const on = (e: KeyboardEvent) => {
          e.preventDefault();
          if (e.key === 'Escape') { done(); return; }
          const acc = accelerator(e);
          if (!acc) return;
          void update({ hotkeys: { [key]: acc } }).then(done);
        };
        const done = () => { window.removeEventListener('keydown', on, true); b.textContent = pretty(s.hotkeys[key]) || 'Nenhum'; };
        window.addEventListener('keydown', on, true);
      });
      return field(label, b, btn('Limpar', { cls: 'sm ghost', onclick: async () => { await update({ hotkeys: { [key]: '' } }); refresh(); } }));
    };
    return section('Atalhos globais', h('p.small.muted', 'Funcionam mesmo com o Smoove em segundo plano. Use Ctrl, Alt ou Shift com uma tecla.'),
      row('toggleRecord', 'Gravar / parar'), row('togglePause', 'Pausar / continuar'), row('cancel', 'Cancelar gravação'));
  }

  function encoders(): HTMLElement {
    const body = h('div', h('div.muted', 'Carregando…'));
    const run = async (force: boolean) => {
      body.replaceChildren(h('div.row', h('div.progress', { style: 'width:200px' }, h('div')), h('span.small.muted', 'Testando cada encoder com uma codificação real…')));
      const off = window.smoove.probe.onProgress((p) => { const bar = body.querySelector('.progress > div') as HTMLElement | null; if (bar) bar.style.width = `${(p.done / p.total) * 100}%`; });
      try {
        const r = (await window.smoove.probe.get(force)) as { createdAt: string; encoders: EncRow[]; capture: { ddagrab: boolean; ddagrabReason?: string; gdigrab: boolean } };
        const rows = r.encoders.filter((e) => e.compiled || e.hardware);
        body.replaceChildren(
          h('div.row', { style: 'margin-bottom:10px' },
            h('span.pill', { class: r.capture.ddagrab ? 'ok' : 'bad' }, `Desktop Duplication ${r.capture.ddagrab ? 'ok' : 'indisponível'}`),
            h('span.pill', { class: r.capture.gdigrab ? 'ok' : 'bad' }, `GDI ${r.capture.gdigrab ? 'ok' : 'indisponível'}`),
            h('span.spacer'), h('span.small.muted', `Testado em ${new Date(r.createdAt).toLocaleString('pt-BR')}`)),
          h('table.list', h('thead', h('tr', h('th', 'Encoder'), h('th', 'Codec'), h('th', 'Tipo'), h('th', 'Estado'), h('th', '10 bits'), h('th', 'Detalhe'))),
            h('tbody', ...rows.map((e) => h('tr',
              h('td', e.label, e.vendor === 'amd' || e.vendor === 'intel' ? h('span.small.muted', { style: 'display:block' }, `não testado em hardware ${e.vendor === 'amd' ? 'AMD' : 'Intel'}`) : null), h('td', e.codec.toUpperCase()), h('td', e.hardware ? 'Hardware' : 'CPU'),
              h('td', h('span.pill', { class: e.works ? 'ok' : 'bad' }, e.works ? 'Funciona' : e.compiled ? 'Falhou' : 'Ausente')),
              h('td', e.works ? (e.tenBit ? 'Sim' : 'Não') : '—'),
              h('td.reason', e.works ? `${e.ms} ms no teste` : e.reason ?? ''))))));
      } catch (err) { body.replaceChildren(h('div.notice.error', icon('warn'), errorText(err))); }
      off();
    };
    void run(false);
    return section('Encoders e captura',
      h('div.row', { style: 'margin-bottom:12px' }, h('p.small.muted', { style: 'flex:1;margin:0' }, 'Cada encoder é testado com uma codificação real. Os que falham não são oferecidos no modo automático, e a exportação explica o motivo da troca.'),
        btn('Testar novamente', { icon: 'refresh', cls: 'sm', onclick: () => void run(true) })),
      body);
  }

  function presets(): HTMLElement {
    const list = h('div.preset-list');
    const load = async () => {
      const ps = await window.smoove.presets.list();
      list.replaceChildren(...ps.map((p: Preset) => h('div.preset',
        h('div.p-name', p.name, p.builtIn ? h('span.pill', { style: 'margin-left:8px' }, 'incluída') : null),
        h('div.p-desc', p.description),
        h('div.row',
          ctx.store ? btn('Aplicar ao projeto', { cls: 'sm', onclick: async () => {
            const { applyPresetToEdit } = await import('@core/project/presets');
            ctx.store!.update((e) => { Object.assign(e, applyPresetToEdit(e, p)); });
            toast(`“${p.name}” aplicada ao projeto aberto.`, 'ok');
          } }) : null,
          btn(null, { icon: 'fileDown', cls: 'sm ghost', title: 'Exportar arquivo', onclick: async () => { const f = await window.smoove.presets.exportFile(p); if (f) toast('Predefinição exportada.', 'ok'); } }),
          !p.builtIn ? btn(null, { icon: 'trash', cls: 'sm ghost', title: 'Excluir', onclick: async () => { if (await confirmDialog(`Excluir “${p.name}”?`, 'Esta predefinição será removida.', 'Excluir', true)) { await window.smoove.presets.remove(p.id); void load(); } } }) : null))));
    };
    void load();
    return section('Predefinições',
      h('div.row', { style: 'margin-bottom:12px' },
        h('p.small.muted', { style: 'flex:1;margin:0' }, 'Estilos prontos de cursor, zoom, webcam, fundo e exportação. Aplicar não altera os cortes do vídeo.'),
        ctx.store ? btn('Salvar ajustes do projeto aberto', { icon: 'plus', cls: 'sm', onclick: async () => {
          const name = await promptDialog('Salvar predefinição', ctx.store!.project.manifest.name, 'Salvar', 'Guarda fundo, cursor, cliques, zoom, webcam e áudio do projeto aberto para usar nas próximas gravações.');
          if (!name) return;
          try {
            const { presetFromEdit, presetNamed } = await import('@core/project/presets');
            const all = await window.smoove.presets.list();
            const old = presetNamed(all, name);
            if (old && !(await confirmDialog(`Substituir “${old.name}”?`, 'Já existe uma predefinição sua com esse nome. Ela será trocada pelos ajustes atuais.', 'Substituir'))) return;
            await window.smoove.presets.save(presetFromEdit(ctx.store!.edit, name, all, s.export));
            toast(`Predefinição “${name}” salva.`, 'ok');
          } catch (e) { toast(errorText(e), 'error'); }
          void load();
        } }) : null,
        btn('Importar', { icon: 'fileUp', cls: 'sm', onclick: async () => { try { const p = await window.smoove.presets.importFile(); if (p) { toast(`“${p.name}” importada.`, 'ok'); void load(); } } catch (e) { toast(`Arquivo inválido: ${errorText(e)}`, 'error'); } } })),
      list);
  }

  function diagnostic(): HTMLElement {
    const status = h('div');
    let last = '';
    const openBtn = btn('Abrir pasta do relatório', { icon: 'folder', cls: 'sm', onclick: () => void window.smoove.diag.openFolder(last) });
    const runBtn = btn('Testar encoders e gerar relatório', { icon: 'cpu', cls: 'sm primary', onclick: async () => {
      runBtn.disabled = true;
      status.replaceChildren(h('div.row', h('div.progress', { style: 'width:200px' }, h('div')), h('span.small.muted', 'Preparando…')));
      const off = window.smoove.diag.onProgress((p) => {
        const bar = status.querySelector('.progress > div') as HTMLElement | null;
        if (bar) bar.style.width = `${(p.done / p.total) * 100}%`;
        const lbl = status.querySelector('span'); if (lbl) lbl.textContent = `Testando ${p.label} (${p.done}/${p.total})…`;
      });
      try {
        const r = await window.smoove.diag.run();
        last = r.file;
        status.replaceChildren(h('div.notice', icon('ok'), h('span', 'Relatório gerado: ', h('code', r.file.split(/[\\/]/).pop() ?? ''), '. Abra a pasta e envie o arquivo para quem pediu o teste.')));
        void window.smoove.diag.openFolder(r.file);
      } catch (err) { status.replaceChildren(h('div.notice.error', icon('warn'), errorText(err))); }
      off();
      runBtn.disabled = false;
    } }) as HTMLButtonElement;
    return section('Diagnóstico',
      h('p.small.muted', 'Testa cada encoder (NVIDIA, AMD, Intel, Media Foundation e CPU) com uma codificação real de 120 quadros, testa a captura de tela e gera um único arquivo .txt com o resultado, o comando usado, o tempo, o fps e as mensagens do FFmpeg. Nome de usuário, nome do computador e pasta pessoal são trocados por marcadores. Nada é enviado: você manda o arquivo se quiser.'),
      info.devBuild ? h('p.small', { style: 'color:var(--accent)' }, 'Build de teste: o log detalhado está ligado.') : null,
      h('div.row.wrap', { style: 'margin:12px 0' }, runBtn, openBtn), status);
  }

  let disposeUpdates: (() => void) | null = null;
  function updates(): HTMLElement {
    disposeUpdates?.();
    const p = updatePanel({ autoCheck: s.updates?.autoCheck !== false, onAutoCheck: (v) => void update({ updates: { autoCheck: v } }) });
    disposeUpdates = p.dispose;
    const sec = section('Atualizações', p.el);
    sec.id = 'updates';
    return sec;
  }

  function privacy(): HTMLElement {
    const t = h('input', { type: 'checkbox', checked: s.privacy.analyzeFacesLocally, onchange: () => void update({ privacy: { analyzeFacesLocally: t.checked } }) });
    return section('Privacidade',
      h('p.small.muted', 'Sem conta, sem telemetria, sem upload. Gravações e análises de voz e de rosto ficam nesta máquina, e o app bloqueia qualquer conexão de rede, inclusive a telemetria de bibliotecas. A única exceção é a busca por atualizações no GitHub (veja Atualizações), que você pode desligar. Câmera e microfone só são abertos quando você escolhe um dispositivo.'),
      h('div.field', h('div.label', 'Analisar o rosto após gravar'), h('label.switch', t, h('span'))));
  }

  function about(): HTMLElement {
    const link = (label: string, url: string) => btn(label, { icon: 'external', cls: 'sm ghost', onclick: () => void window.smoove.app.openExternal(url) });
    return section(`Sobre o ${BRANDING.productName}`,
      h('p', `${BRANDING.productName} ${BRANDING.version} — ${BRANDING.tagline}`),
      h('p.small.muted', `Desenvolvido por ${BRANDING.developer.name}. Baseado em ${BRANDING.credits.derivedFrom.name} (${BRANDING.credits.derivedFrom.license}), de ${BRANDING.credits.derivedFrom.author}.`),
      h('p.small.muted', `Electron ${info.electron} · Chromium ${info.chrome} · ${info.platform}/${info.arch}`),
      h('div.row.wrap', link('Repositório', BRANDING.links.repository), link('Versões', BRANDING.links.releases), link('Problemas', BRANDING.links.issues), link(BRANDING.credits.derivedFrom.name, BRANDING.credits.derivedFrom.url),
        btn('Abrir logs', { icon: 'folder', cls: 'sm ghost', onclick: () => void window.smoove.app.openLogs() })));
  }

  function refresh(): void {
    el.replaceChildren(h('h1', 'Ajustes'), h('p.lede', 'Configurações gerais, atalhos, encoders e predefinições.'), general(), performance(), updates(), hotkeys(), encoders(), diagnostic(), presets(), privacy(), about());
    if (focusUpdates) { focusUpdates = false; requestAnimationFrame(() => el.querySelector('#updates')?.scrollIntoView({ block: 'start' })); }
  }

  void (async () => {
    [s, info] = await Promise.all([window.smoove.settings.get(), window.smoove.app.info()]);
    refresh();
  })();
  return { el, dispose: () => disposeUpdates?.() };
}
