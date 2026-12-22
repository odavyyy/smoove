import { h, btn, icon, toast, errorText, fmtTime, fmtDate, confirmDialog, promptDialog } from '../ui';
import type { AppCtx, View } from '../main';

interface ProjectItem { dir: string; name: string; updatedAt: string; createdAt: string; duration: number; thumbnail?: string; recovering?: boolean; hasWebcam?: boolean }

export function homeView(ctx: AppCtx): View {
  const list = h('div');
  const el = h('div.page',
    h('div.home-hero',
      h('div', h('h1', 'Projetos'), h('p.lede', 'Grave a tela com cursor, cliques, webcam e áudio. Tudo fica nesta máquina: nenhuma gravação ou análise sai dela.')),
      h('div.row', btn('Abrir pasta', { icon: 'folder', cls: 'ghost', onclick: () => void window.smoove.projects.openFolder() }), btn('Nova gravação', { icon: 'record', cls: 'record lg', onclick: () => ctx.go('record') }))),
    list);

  async function load(): Promise<void> {
    let items: ProjectItem[];
    try { items = (await window.smoove.projects.list()) as unknown as ProjectItem[]; } catch (e) { list.replaceChildren(h('div.notice.error', icon('warn'), errorText(e))); return; }
    const recovering = items.filter((p) => p.recovering);
    const normal = items.filter((p) => !p.recovering);
    list.replaceChildren();
    for (const p of recovering) {
      list.append(h('div.notice', { style: 'margin-bottom:16px;align-items:center' }, icon('warn'),
        h('div', { style: 'flex:1' }, h('b', 'Gravação interrompida: '), `${p.name}. Os arquivos foram preservados e podem ser recuperados.`),
        btn('Recuperar', { cls: 'sm', onclick: async () => {
          try { toast('Recuperando…'); const r = await window.smoove.projects.recover(p.dir); toast('Gravação recuperada.', 'ok'); await ctx.openProject(r.dir); }
          catch (e) { toast(`Falha ao recuperar: ${errorText(e)}`, 'error'); }
        } }),
        btn('Descartar', { cls: 'sm ghost', onclick: async () => { if (await confirmDialog('Descartar gravação interrompida?', 'A pasta vai para a lixeira do sistema.', 'Descartar', true)) { await window.smoove.projects.trash(p.dir); void load(); } } })));
    }
    if (!normal.length) {
      list.append(h('div.empty', h('h3', 'Nenhum projeto ainda'), h('p', 'Sua primeira gravação aparece aqui.'), btn('Gravar agora', { icon: 'record', cls: 'record', onclick: () => ctx.go('record') })));
      return;
    }
    const grid = h('div.projects');
    for (const p of normal) {
      const card = h('button.project', { type: 'button', onclick: () => void ctx.openProject(p.dir) },
        h('div.thumb', { style: p.thumbnail ? `background-image:url("${p.thumbnail}")` : '' }, h('span.dur', fmtTime(p.duration))),
        h('div.meta', h('div', h('div.name', p.name), h('div.date', fmtDate(p.updatedAt))),
          btn(null, { icon: 'edit', cls: 'ghost sm', title: 'Renomear', onclick: async (e) => { e.stopPropagation(); const n = await promptDialog('Renomear projeto', p.name); if (n) { await window.smoove.projects.rename(p.dir, n); if (ctx.store?.dir === p.dir) ctx.store.project.manifest.name = n.slice(0, 100); void load(); } } }),
          btn(null, { icon: 'trash', cls: 'ghost sm', title: 'Mover para a lixeira', onclick: async (e) => {
            e.stopPropagation();
            if (!(await confirmDialog(`Excluir “${p.name}”?`, 'A pasta do projeto vai para a lixeira do sistema e pode ser restaurada de lá.', 'Mover para a lixeira', true))) return;
            try { await window.smoove.projects.trash(p.dir); if (ctx.store?.dir === p.dir) ctx.store = null; void load(); } catch (err) { toast(errorText(err), 'error'); }
          } })));
      grid.append(card);
    }
    list.append(grid);
  }
  void load();
  return { el };
}
