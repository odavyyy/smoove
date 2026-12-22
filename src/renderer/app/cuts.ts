/**
 * "Cortes" panel: finds the stretches where nothing happens, shows them on the
 * timeline while the user adjusts the rules, and removes or speeds them up in
 * one undoable step.
 */
import { h, btn, icon, toast, fmtTime, errorText } from './ui';
import { renderSections, objectBinding, type Section, type Syncs } from './controls';
import type { EditorStore } from './store';
import { applyQuiet, mouseActivity, quietRanges, type Range } from '@core/time/autocut';
import { totalOut } from '@core/time/timeline';

interface Rules { voice: boolean; screen: boolean; mouse: boolean; minQuiet: number; padding: number; action: 'cut' | 'speed'; speed: number }

export interface CutsPanel {
  render(syncs: Syncs, collapsed: Map<string, boolean>): HTMLElement;
  /** Quiet stretches with the current rules (source time), for the timeline. */
  quiet(): Range[];
}

export function cutsPanel(store: EditorStore, o: { runVad: () => Promise<void>; onChange: () => void; rerender: () => void }): CutsPanel {
  const rec = store.project.manifest.recording;
  const hasScreen = rec.screen.backend !== 'cursor-only';
  const rules: Rules = { voice: !!rec.mic, screen: hasScreen, mouse: true, minQuiet: 0.8, padding: 0.2, action: 'cut', speed: 4 };
  const mouse = mouseActivity(store.project.cursor, store.project.clicks, rec.screen.height);
  let job: Promise<void> | null = null;
  let progress = 0;
  let failed = '';

  /** Runs the analyses the chosen rules need, once. */
  function prepare(): void {
    const needVad = rules.voice && !!rec.mic && !store.project.vad;
    const needScreen = rules.screen && hasScreen && !store.project.activity;
    if (job || failed || (!needVad && !needScreen)) return;
    job = (async () => {
      try {
        if (needScreen) {
          const off = window.smoove.analysis.onScreenProgress((f) => { progress = f; bar.style.width = `${Math.round(f * 100)}%`; });
          try { store.setProject({ activity: await window.smoove.analysis.screen(store.dir) }); } finally { off(); }
        }
        if (needVad) await o.runVad();
        if (rules.voice && rec.mic && !store.project.vad) failed = 'A detecção de voz falhou.';
      } catch (e) { failed = errorText(e); }
      job = null;
      o.rerender();
    })();
  }
  const bar = h('div');

  const ready = () => (!rules.voice || !rec.mic || !!store.project.vad) && (!rules.screen || !hasScreen || !!store.project.activity);

  function quiet(): Range[] {
    if (!ready()) return [];
    const keep: Range[][] = [];
    if (rules.voice && store.project.vad) keep.push(store.project.vad.segments);
    if (rules.screen && store.project.activity) keep.push(store.project.activity);
    if (rules.mouse) keep.push(mouse);
    if (!keep.length) return []; // nothing chosen: everything would count as quiet
    return quietRanges({ duration: rec.screen.duration, keep, minQuiet: rules.minQuiet, padding: rules.padding });
  }
  const result = () => applyQuiet(store.edit.segments, quiet(), rules.action === 'speed' ? rules.speed : undefined);

  const summary = h('div.cut-summary', { 'aria-live': 'polite' });
  const apply = btn('Remover', { cls: 'primary', onclick: () => {
    const before = totalOut(store.edit.segments);
    const next = result();
    store.update((e) => { e.segments = next; });
    toast(`O vídeo ficou ${fmtTime(before - totalOut(next))} mais curto. Ctrl+Z desfaz.`, 'ok');
  } });
  const restore = btn('Restaurar a gravação inteira', { cls: 'ghost', icon: 'undo', title: 'Tira todos os cortes e velocidades, inclusive os que você fez à mão', onclick: () => {
    store.update((e) => { e.segments = [{ id: 'seg-0', srcStart: 0, srcEnd: rec.screen.duration, speed: 1 }]; });
    toast('Gravação inteira de volta. Ctrl+Z desfaz.', 'ok');
  } });

  function refresh(): void {
    const label = rules.action === 'cut' ? 'Remover' : 'Acelerar';
    apply.disabled = true;
    apply.textContent = label;
    const s = store.edit.segments;
    restore.hidden = s.length === 1 && s[0].srcStart === 0 && Math.abs(s[0].srcEnd - rec.screen.duration) < 0.01 && s[0].speed === 1 && s[0].speedEnd === undefined;
    if (failed) { summary.replaceChildren(h('div.notice.error', icon('warn'), failed)); return; }
    if (!ready()) {
      bar.style.width = `${Math.round(progress * 100)}%`;
      summary.replaceChildren(h('div.small.muted', 'Procurando onde nada acontece…'), h('div.progress', bar));
      return;
    }
    const before = totalOut(s);
    const saved = before - totalOut(result());
    if (saved < 0.05) {
      summary.replaceChildren(h('div.small.muted', !rules.voice && !rules.screen && !rules.mouse ? 'Escolha pelo menos uma coisa para manter.' : 'Nenhuma pausa encontrada com estes ajustes.'));
      return;
    }
    const n = quiet().filter((q) => s.some((x) => q.end > x.srcStart && q.start < x.srcEnd)).length;
    summary.replaceChildren(h('b.num', `${fmtTime(before)} → ${fmtTime(before - saved)}`), h('div.small.muted', `${n === 1 ? '1 pausa, marcada' : `${n} pausas, marcadas`} na linha do tempo`));
    apply.textContent = `${label} ${n === 1 ? '1 pausa' : `${n} pausas`}`;
    apply.disabled = false;
  }

  const binding = objectBinding(() => rules, (_p, _v, live) => { if (live) changed(); else { failed = ''; o.rerender(); } }, () => changed());
  function changed(): void { refresh(); o.onChange(); }

  function sections(): Section[] {
    return [
      { title: 'Cortes automáticos', intro: 'Encontra as pausas em que nada acontece e tira todas de uma vez. Você decide o que precisa ficar.', controls: [
        { kind: 'toggle', path: 'voice', label: 'Manter onde há voz', hint: 'Usa a detecção de voz do microfone. A sensibilidade fica na aba Áudio.', when: () => !!rec.mic },
        { kind: 'toggle', path: 'screen', label: 'Manter onde a tela muda', hint: 'Digitação, rolagem, vídeos, janelas abrindo. O cursor de texto piscando não conta.', when: () => hasScreen },
        { kind: 'toggle', path: 'mouse', label: 'Manter onde o mouse se mexe', hint: 'Movimentos e cliques.' },
        { kind: 'slider', path: 'minQuiet', label: 'Pausa mínima', min: 0.3, max: 5, step: 0.1, unit: 's', hint: 'Pausas mais curtas que isso ficam, para a fala não perder o ritmo.' },
        { kind: 'slider', path: 'padding', label: 'Folga', min: 0, max: 1, step: 0.05, unit: 's', hint: 'Quanto sobra antes e depois de cada parte mantida.' },
        { kind: 'segmented', path: 'action', label: 'O que fazer com as pausas', options: [['cut', 'Remover'], ['speed', 'Acelerar']], describe: { cut: 'As pausas somem do vídeo. A gravação original não é apagada.', speed: 'As pausas passam rápido. Bom para esperas e carregamentos.' } },
        { kind: 'slider', path: 'speed', label: 'Velocidade', min: 2, max: 16, step: 0.5, unit: '×', when: (r: Rules) => r.action === 'speed' },
        { kind: 'custom', render: () => h('div.stack', summary, apply, restore) },
      ] },
    ];
  }

  return {
    quiet,
    render(syncs, collapsed) {
      prepare();
      refresh();
      syncs.push(refresh);
      return renderSections(sections(), binding, collapsed, syncs, 'cuts');
    },
  };
}
