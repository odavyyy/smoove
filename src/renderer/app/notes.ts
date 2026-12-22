/** "Anotações" tab: add text, arrows, boxes, spotlights and hidden areas; edit the selected one. */
import { h, btn, icon, toast, fmtTime } from './ui';
import type { Section, Syncs } from './controls';
import type { EditorStore } from './store';
import type { Annotation, AnnotationKind } from '@shared/project';

export const NOTE_KINDS: Record<AnnotationKind, { label: string; icon: string; title: string }> = {
  text: { label: 'Texto', icon: 'text', title: 'Escrever sobre a gravação' },
  arrow: { label: 'Seta', icon: 'arrow', title: 'Apontar para alguma coisa' },
  box: { label: 'Caixa', icon: 'stop', title: 'Contornar uma área' },
  highlight: { label: 'Destaque', icon: 'spotlight', title: 'Escurecer tudo, menos uma área' },
  blur: { label: 'Ocultar', icon: 'hide', title: 'Desfocar ou tapar uma informação' },
};

export function noteName(a: Annotation): string {
  return a.kind === 'text' ? a.text.split('\n')[0].trim() || 'Texto vazio' : NOTE_KINDS[a.kind].label;
}

interface Opts {
  selected: () => string | null;
  select: (id: string) => void;
  add: (kind: AnnotationKind) => void;
  remove: () => void;
  /** Source time under the playhead. */
  now: () => number;
}

export function noteSections(store: EditorStore, o: Opts, syncs: Syncs): Section[] {
  const list = store.edit.annotations;
  const out: Section[] = [{
    title: 'Anotações', intro: 'Coloque sobre a gravação e arraste na prévia para posicionar. Elas acompanham o zoom e os cortes.', controls: [
      { kind: 'custom', render: () => h('div.note-add', ...(Object.keys(NOTE_KINDS) as AnnotationKind[]).map((k) => btn(NOTE_KINDS[k].label, { icon: NOTE_KINDS[k].icon, cls: 'sm', title: NOTE_KINDS[k].title, onclick: () => o.add(k) }))) },
      { kind: 'custom', when: () => list.length > 0, render: () => h('div.note-list', ...[...list].sort((a, b) => a.start - b.start).map((a) => {
        const name = h('span', noteName(a));
        const when = h('span.num.muted', '');
        const sync = () => {
          const now = store.edit.annotations.find((x) => x.id === a.id);
          if (now) { name.textContent = noteName(now); when.textContent = `${fmtTime(now.start)} a ${fmtTime(now.end)}`; }
        };
        sync(); syncs.push(sync);
        return h('button', { type: 'button', 'aria-pressed': String(a.id === o.selected()), title: 'Selecionar e ir até ela', onclick: () => o.select(a.id) }, icon(NOTE_KINDS[a.kind].icon), name, when);
      })) },
    ],
  }];
  const i = list.findIndex((a) => a.id === o.selected());
  if (i < 0) return out;
  const p = `annotations.${i}`;
  const kind = list[i].kind;
  const edit = (fn: (a: Annotation, dur: number) => string | void) => {
    let problem: string | void;
    store.update((e) => { problem = fn(e.annotations[i], store.project.manifest.recording.screen.duration); });
    if (problem!) toast(problem);
  };
  out.push({
    title: `${NOTE_KINDS[kind].label}: ajustes`, controls: [
      { kind: 'custom', label: 'Texto', when: () => kind === 'text', render: () => {
        const ta = h('textarea', { id: 'note-text', rows: 2, 'aria-label': 'Texto da anotação', maxlength: '400' });
        ta.value = list[i].text;
        ta.addEventListener('input', () => store.update((e) => { e.annotations[i].text = ta.value; }, true));
        ta.addEventListener('change', () => store.commit());
        syncs.push(() => { if (document.activeElement !== ta) ta.value = store.edit.annotations[i]?.text ?? ''; });
        return ta;
      } },
      { kind: 'segmented', path: `${p}.hide`, label: 'Como ocultar', when: () => kind === 'blur', options: [['blur', 'Desfocar'], ['pixel', 'Pixelar'], ['solid', 'Tapar']], describe: {
        blur: 'Borra a área. Fica discreto.', pixel: 'Quadrados grandes, no estilo mosaico.',
        solid: 'Cobre com uma cor. O mais seguro para senhas, chaves e documentos.' } },
      { kind: 'slider', path: `${p}.strength`, label: 'Intensidade', min: 0, max: 100, step: 1, scale: 100, unit: '%', when: () => kind === 'blur' && list[i].hide !== 'solid', hint: 'Letras grandes precisam de mais. Confira na prévia se não dá para ler.' },
      { kind: 'slider', path: `${p}.strength`, label: 'Escurecer o resto', min: 10, max: 95, step: 1, scale: 100, unit: '%', when: () => kind === 'highlight' },
      { kind: 'slider', path: `${p}.size`, label: 'Tamanho do texto', min: 16, max: 160, step: 1, when: () => kind === 'text' },
      { kind: 'slider', path: `${p}.thickness`, label: 'Espessura', min: 2, max: 30, step: 1, when: () => kind === 'arrow' || kind === 'box' },
      { kind: 'color', path: `${p}.color`, label: 'Cor', when: () => kind !== 'highlight' && (kind !== 'blur' || list[i].hide === 'solid') },
      { kind: 'toggle', path: `${p}.filled`, label: 'Fundo colorido', when: () => kind === 'text', hint: 'Desligado: só as letras, com sombra.' },
      { kind: 'custom', label: 'Quando aparece', hint: 'Também dá para arrastar o bloco e as pontas na linha do tempo.' + (kind === 'blur' ? ' A área fica parada: se a página rolar, confira se ainda cobre o que precisa.' : ''), render: () => h('div.row.wrap',
        btn('Começar aqui', { cls: 'sm', title: 'Começa na posição atual', onclick: () => edit((a, dur) => { const t = o.now(); if (t >= a.end - 0.1) a.end = Math.min(dur, t + (a.end - a.start)); a.start = Math.min(t, a.end - 0.1); }) }),
        btn('Terminar aqui', { cls: 'sm', title: 'Termina na posição atual', onclick: () => edit((a) => { const t = o.now(); if (t < a.start + 0.1) return 'Avance o vídeo para depois do começo da anotação.'; a.end = t; }) }),
        btn('Gravação inteira', { cls: 'sm', onclick: () => edit((a, dur) => { a.start = 0; a.end = dur; }) })) },
      { kind: 'custom', render: () => btn('Excluir', { icon: 'trash', cls: 'sm danger', onclick: () => o.remove() }) },
    ],
  });
  return out;
}
