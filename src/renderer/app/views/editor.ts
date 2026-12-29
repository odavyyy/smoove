import { h, btn, icon, toast, errorText, fmtTime, promptDialog, confirmDialog } from '../ui';
import { applyPresetToEdit, presetFromEdit, presetNamed, type Preset } from '@core/project/presets';
import type { AppCtx, View } from '../main';
import { Player } from '../player';
import { Timeline } from '../timeline';
import { renderSections, type Binding, type Section, type Syncs } from '../controls';
import { setPath } from '../store';
import { CANVAS, CURSOR, CLICKS, CAMERA3D, ZOOM, WEBCAM, AUDIO, EASINGS, EASING_DESCRIBE } from '../panels';
import { splitAt, removeSegment, setSpeed, outputToSource, sourceToOutputs, totalOut } from '@core/time/timeline';
import { analyzeVoice, analyzeFaces } from '../../analysis/run';
import { cutsPanel } from '../cuts';
import { matchCursorStyle } from '@core/cursor/styles';
import type { AnnotationKind, ZoomKeyframe } from '@shared/project';
import { newAnnotation, visibleAt } from '@core/annotations';
import { noteSections } from '../notes';
import { StageOverlay } from '../stage';
import { LEVELS, QUALITY_OPTIONS, parseQuality } from '@core/preview/quality';

type Tab = 'cuts' | 'notes' | 'canvas' | 'cursor' | 'clicks' | 'zoom' | 'webcam' | 'audio';
const TABS: Array<[Tab, string, string]> = [['cuts', 'split', 'Cortes'], ['notes', 'shapes', 'Anotações'], ['canvas', 'canvas', 'Fundo'], ['cursor', 'cursor', 'Cursor'], ['clicks', 'effects', 'Cliques'], ['zoom', 'zoomIn', 'Zoom'], ['webcam', 'camera', 'Webcam'], ['audio', 'volume', 'Áudio']];
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 8];

export function editorView(ctx: AppCtx): View {
  const store = ctx.store!;
  const rec = store.project.manifest.recording;
  let tab: Tab = 'zoom';
  const collapsed = new Map<string, boolean>();

  // ---------------------------------------------------------------- preview
  const canvas = h('canvas', { 'aria-label': 'Prévia do vídeo' });
  const loading = h('div.loading', 'Carregando a gravação…');
  const stageCanvas = h('div.stage-canvas', canvas, loading);
  const player = new Player(store, canvas, stageCanvas);
  const tcNow = h('b');
  const tcTotal = h('span');
  const playBtn = btn(null, { icon: 'play', cls: 'primary', title: 'Reproduzir', kbd: 'Espaço', onclick: () => player.toggle() });
  const loopBtn = h('button.btn.ghost.sm', { type: 'button', 'aria-pressed': 'false', title: 'Repetir' }, 'Repetir');
  loopBtn.addEventListener('click', () => { player.loop = !player.loop; loopBtn.setAttribute('aria-pressed', String(player.loop)); });
  const autoOpt = h('option', { value: 'auto' }, 'Automática');
  const qualitySel = h('select', { 'aria-label': 'Qualidade da prévia', title: 'Qualidade da prévia enquanto o vídeo toca. Diminua se estiver travando. O vídeo exportado sai sempre com a qualidade total.', style: 'width:auto;height:28px' },
    autoOpt, ...QUALITY_OPTIONS.filter(([id]) => id !== 'auto').map(([id, label]) => h('option', { value: id }, label)));
  qualitySel.addEventListener('change', () => { const q = parseQuality(qualitySel.value); player.setQuality(q); void window.smoove.settings.update({ preview: { quality: q } }); });
  player.onQuality = () => { autoOpt.textContent = player.level > 0 && qualitySel.value === 'auto' ? `Automática (${LEVELS[player.level].label.toLowerCase()})` : 'Automática'; };
  void window.smoove.settings.get().then((st) => { qualitySel.value = parseQuality((st as { preview?: { quality?: unknown } }).preview?.quality); player.setQuality(parseQuality(qualitySel.value)); });
  const transport = h('div.transport',
    btn(null, { icon: 'back', cls: 'ghost', title: 'Início', kbd: 'Home', onclick: () => player.seek(0) }),
    btn(null, { icon: 'left', cls: 'ghost', title: 'Quadro anterior', kbd: '←', onclick: () => player.step(-1) }),
    playBtn,
    btn(null, { icon: 'right', cls: 'ghost', title: 'Próximo quadro', kbd: '→', onclick: () => player.step(1) }),
    btn(null, { icon: 'fwd', cls: 'ghost', title: 'Fim', kbd: 'End', onclick: () => player.seek(player.duration) }),
    h('div.tc', tcNow, ' / ', tcTotal), loopBtn, h('div.spacer'),
    h('label.preview-quality', h('span.small.muted', 'Prévia'), qualitySel),
    btn('Exportar', { icon: 'export', cls: 'primary', onclick: () => ctx.go('export') }));
  const stage = h('div.stage', stageCanvas, transport);

  const fps = rec.screen.fps || 30;
  player.onTime = (t) => { tcNow.textContent = fmtTime(t, true, fps); timeline.updatePlayhead(t); };
  player.onDraw = () => overlay.update();
  player.onState = () => { overlay.update(); playBtn.replaceChildren(icon(player.playing ? 'pause' : 'play')); playBtn.title = player.playing ? 'Pausar (Espaço)' : 'Reproduzir (Espaço)'; };
  player.onError = (m) => toast(m, 'error');

  // ---------------------------------------------------------------- timeline
  const timeline = new Timeline(store, player);
  const overlay = new StageOverlay(store, player, {
    sel: () => timeline.sel,
    select: (s) => { timeline.sel = s; timeline.onSelect?.(); timeline.render(); },
    editText: () => { const ta = inspBody.querySelector<HTMLTextAreaElement>('#note-text'); ta?.focus(); ta?.select(); },
  });
  stageCanvas.append(overlay.el);
  const speedSel = h('select', { 'aria-label': 'Velocidade do trecho', style: 'width:96px;height:26px' }, ...SPEEDS.map((s) => h('option', { value: String(s) }, `${s}×`)));
  const rampSel = h('select', { 'aria-label': 'Rampa até', style: 'width:118px;height:26px', title: 'Rampa de velocidade: acelera ou desacelera gradualmente ao longo do trecho' }, h('option', { value: '' }, 'Sem rampa'), ...SPEEDS.map((s) => h('option', { value: String(s) }, `rampa → ${s}×`)));
  const undoBtn = btn(null, { icon: 'undo', cls: 'ghost sm', title: 'Desfazer', kbd: 'Ctrl+Z', onclick: () => store.undo() });
  const redoBtn = btn(null, { icon: 'redo', cls: 'ghost sm', title: 'Refazer', kbd: 'Ctrl+Shift+Z', onclick: () => store.redo() });
  const delBtn = btn('Remover', { icon: 'trash', cls: 'ghost sm', kbd: 'Delete', onclick: () => deleteSelection() });
  const selIndex = () => store.edit.segments.findIndex((s) => s.id === timeline.sel.id);
  const segIndexForSpeed = () => (timeline.sel.kind === 'segment' && selIndex() >= 0 ? selIndex() : outputToSource(store.edit.segments, Math.min(player.outT, totalOut(store.edit.segments) - 1e-3)).index);
  speedSel.addEventListener('change', () => { const i = segIndexForSpeed(); const s = store.edit.segments[i]; store.update((e) => { e.segments = setSpeed(e.segments, i, Number(speedSel.value), s.speedEnd); }); });
  rampSel.addEventListener('change', () => { const i = segIndexForSpeed(); const s = store.edit.segments[i]; store.update((e) => { e.segments = setSpeed(e.segments, i, s.speed, rampSel.value ? Number(rampSel.value) : undefined); }); });
  const toolbar = h('div.tl-toolbar',
    undoBtn, redoBtn, h('span.sep'),
    btn('Dividir', { icon: 'split', cls: 'ghost sm', kbd: 'S', onclick: () => split() }), delBtn, h('span.sep'),
    h('span.small.muted', { style: 'margin-right:4px' }, 'Velocidade'), speedSel, rampSel, h('span.sep'),
    btn('Zoom manual', { icon: 'plus', cls: 'ghost sm', title: 'Adicionar zoom manual na posição atual (Z)', onclick: () => addKeyframe() }),
    h('div.spacer'),
    btn(null, { icon: 'zoomOut', cls: 'ghost sm', title: 'Afastar a linha do tempo', onclick: () => timeline.setZoom(timeline.pxPerSec / 1.4) }),
    btn(null, { icon: 'zoomIn', cls: 'ghost sm', title: 'Aproximar a linha do tempo (Ctrl+roda)', onclick: () => timeline.setZoom(timeline.pxPerSec * 1.4) }),
    btn('Ajustar', { cls: 'ghost sm', title: 'Mostrar o vídeo inteiro', onclick: () => timeline.fit() }));
  const analysisBar = h('div.analysis-bar', { hidden: true });
  const timelineWrap = h('div.timeline-wrap', toolbar, analysisBar, timeline.el);

  function syncToolbar(): void {
    undoBtn.disabled = !store.canUndo;
    redoBtn.disabled = !store.canRedo;
    const i = segIndexForSpeed();
    const s = store.edit.segments[i];
    if (s) { speedSel.value = String(SPEEDS.includes(s.speed) ? s.speed : 1); rampSel.value = s.speedEnd !== undefined && SPEEDS.includes(s.speedEnd) ? String(s.speedEnd) : ''; }
    delBtn.disabled = !(timeline.sel.kind === 'keyframe' || timeline.sel.kind === 'annotation' || (timeline.sel.kind === 'segment' && store.edit.segments.length > 1));
    tcTotal.textContent = fmtTime(player.duration, true, fps);
  }

  function split(): void {
    const before = store.edit.segments.length;
    store.update((e) => { e.segments = splitAt(e.segments, player.outT); });
    if (store.edit.segments.length === before) toast('Posicione o cursor de reprodução dentro de um trecho (não na borda) para dividir.');
  }
  function deleteSelection(): void {
    if (timeline.sel.kind === 'keyframe') {
      const id = timeline.sel.id;
      store.update((e) => { e.zoom.manual = e.zoom.manual.filter((k) => k.id !== id); });
      timeline.sel = { kind: null, id: null };
    } else if (timeline.sel.kind === 'annotation') {
      const id = timeline.sel.id;
      timeline.sel = { kind: null, id: null };
      store.update((e) => { e.annotations = e.annotations.filter((a) => a.id !== id); });
    } else if (timeline.sel.kind === 'segment') {
      const i = selIndex();
      if (store.edit.segments.length <= 1) { toast('O vídeo precisa de pelo menos um trecho.'); return; }
      store.update((e) => { e.segments = removeSegment(e.segments, i); });
      timeline.sel = { kind: null, id: null };
      player.seek(Math.min(player.outT, player.duration));
    }
  }
  /** Source time under the playhead. */
  const srcNow = () => outputToSource(store.edit.segments, Math.min(player.outT, Math.max(0, player.duration - 1e-3))).srcTime;
  function addNote(kind: AnnotationKind): void {
    const v = player.view();
    if (!v) return;
    player.pause();
    // in the middle of what is visible now, whatever the zoom
    const at = player.previewToSource((v.card.x + v.card.w / 2) / v.W, (v.card.y + v.card.h / 2) / v.H)!;
    const a = newAnnotation(kind, srcNow(), rec.screen.duration, at, { x: Math.min(1, v.card.w / v.dw), y: Math.min(1, v.card.h / v.dh) });
    timeline.sel = { kind: 'annotation', id: a.id };
    store.update((e) => { e.annotations.push(a); });
    // past the fade-in, so what was added is on screen right away
    if (a.start > 0 && a.start + 0.4 < a.end) { const o = sourceToOutputs(store.edit.segments, a.start + 0.4)[0]; if (o !== undefined) player.seek(o); }
    if (kind === 'text') { const ta = inspBody.querySelector<HTMLTextAreaElement>('#note-text'); ta?.focus(); ta?.select(); }
  }
  function selectNote(id: string): void {
    timeline.sel = { kind: 'annotation', id };
    const a = store.edit.annotations.find((x) => x.id === id);
    if (a && !visibleAt(a, srcNow())) {
      const o = sourceToOutputs(store.edit.segments, Math.min(a.end, a.start + 0.4))[0] ?? sourceToOutputs(store.edit.segments, (a.start + a.end) / 2)[0];
      if (o !== undefined) player.seek(o); else toast('O momento desta anotação foi cortado do vídeo.');
    }
    renderInspector(); timeline.render(); syncToolbar(); overlay.update();
  }
  function addKeyframe(): void {
    const src = srcNow();
    // start centred on where the cursor is at that moment
    const cur = store.project.cursor;
    let x = 0.5; let y = 0.5;
    if (cur.length) {
      let best = cur[0];
      for (const c of cur) { if (c.t > src) break; best = c; }
      x = best.x / rec.screen.width; y = best.y / rec.screen.height;
    }
    const k: ZoomKeyframe = { id: `kf-${Date.now().toString(36)}`, t: src, duration: 2, x, y, zoom: 2, easing: 'easeInOutCubic', transitionIn: 0.6, transitionOut: 0.6, followCursor: false };
    store.update((e) => { e.zoom.manual.push(k); });
    timeline.sel = { kind: 'keyframe', id: k.id };
    tab = 'zoom';
    renderInspector();
    timeline.render();
  }
  timeline.onSelect = () => { syncToolbar(); const go = { keyframe: 'zoom', annotation: 'notes', webcam: 'webcam' } as const; if (timeline.sel.kind && timeline.sel.kind !== 'segment') tab = go[timeline.sel.kind]; renderInspector(); overlay.update(); };

  // ---------------------------------------------------------------- inspector
  const tabsEl = h('div.tabs', { role: 'tablist' });
  const inspBody = h('div.inspector-body');
  let syncs: Syncs = [];

  // presets: apply one to this project, or save the current look under a name
  let lastRendered = '';
  let presetList: Preset[] = [];
  const presetSel = h('select', { 'aria-label': 'Aplicar predefinição', title: 'Aplica fundo, cursor, cliques, zoom, webcam e áudio de uma vez. Os cortes do vídeo não mudam. Dá para desfazer (Ctrl+Z).', onchange: () => {
    const p = presetList.find((x) => x.id === presetSel.value);
    presetSel.value = '';
    if (!p) return;
    store.update((e) => { Object.assign(e, applyPresetToEdit(e, p)); });
    toast(`“${p.name}” aplicada. Ctrl+Z desfaz.`, 'ok');
  } });
  async function loadPresets(): Promise<void> {
    presetList = await window.smoove.presets.list();
    const opt = (p: Preset) => h('option', { value: p.id }, p.name);
    const mine = presetList.filter((p) => !p.builtIn);
    const groups: Node[] = [h('option', { value: '' }, 'Aplicar predefinição…')];
    if (mine.length) groups.push(h('optgroup', { label: 'Minhas' }, ...mine.map(opt)));
    groups.push(h('optgroup', { label: 'Incluídas' }, ...presetList.filter((p) => p.builtIn).map(opt)));
    presetSel.replaceChildren(...groups);
    presetSel.value = '';
  }
  async function savePreset(): Promise<void> {
    const name = await promptDialog('Salvar predefinição', '', 'Salvar', 'Nome, por exemplo “Tutorial do canal”. Guarda fundo, cursor, cliques, zoom, webcam e áudio deste projeto para usar nas próximas gravações.');
    if (!name) return;
    try {
      await loadPresets();
      const old = presetNamed(presetList, name);
      if (old && !(await confirmDialog(`Substituir “${old.name}”?`, 'Já existe uma predefinição sua com esse nome. Ela será trocada pelos ajustes atuais.', 'Substituir'))) return;
      const settings = await window.smoove.settings.get() as { export?: Preset['export'] };
      const p = presetFromEdit(store.edit, name, presetList, settings.export);
      await window.smoove.presets.save(p);
      await loadPresets();
      toast(`Predefinição “${p.name}” salva. Ela aparece aqui, na tela de gravação e em Ajustes.`, 'ok');
    } catch (e) { toast(errorText(e), 'error'); }
  }
  const presetBar = h('div.preset-bar', presetSel, btn('Salvar', { icon: 'plus', cls: 'sm', title: 'Salvar os ajustes atuais como predefinição', onclick: () => void savePreset() }));
  void loadPresets();
  const inspector = h('aside.inspector', presetBar, tabsEl, inspBody);
  const binding: Binding = {
    state: () => store.edit,
    set: (path, v, live = false) => store.update((e) => setPath(e, path, v), live),
    commit: () => store.commit(),
  };

  const cuts = cutsPanel(store, {
    runVad: () => runVad(),
    onChange: () => { timeline.marks = cuts.quiet(); timeline.render(); },
    rerender: () => { if (tab === 'cuts') { renderInspector(); timeline.render(); } },
  });

  function notice(text: string, action?: HTMLElement): HTMLElement {
    return h('div', { style: 'padding:12px 16px 0' }, h('div.notice', icon('info'), h('div', { style: 'flex:1' }, text, action ? h('div', { style: 'margin-top:8px' }, action) : null)));
  }

  function keyframePanel(): HTMLElement | null {
    if (timeline.sel.kind !== 'keyframe') return null;
    const idx = store.edit.zoom.manual.findIndex((k) => k.id === timeline.sel.id);
    if (idx < 0) return null;
    const p = `zoom.manual.${idx}`;
    const sec: Section = {
      title: 'Zoom manual selecionado', intro: 'Um zoom que você colocou na linha do tempo. Ele tem prioridade sobre o zoom automático enquanto dura.', controls: [
        { kind: 'slider', path: `${p}.zoom`, label: 'Zoom', min: 1, max: 5, step: 0.05, unit: '×', hint: 'Quanto aproxima. 2× = mostra metade da tela.' },
        { kind: 'slider', path: `${p}.duration`, label: 'Duração', min: 0.1, max: 30, step: 0.1, unit: 's', hint: 'Por quanto tempo fica aproximado.' },
        { kind: 'slider', path: `${p}.transitionIn`, label: 'Transição de entrada', min: 0, max: 3, step: 0.05, unit: 's', hint: 'Tempo para chegar ao zoom. 0 = corte seco.' },
        { kind: 'slider', path: `${p}.transitionOut`, label: 'Transição de saída', min: 0, max: 3, step: 0.05, unit: 's', hint: 'Tempo para voltar no fim.' },
        { kind: 'select', path: `${p}.easing`, label: 'Curva', options: EASINGS, describe: EASING_DESCRIBE },
        { kind: 'toggle', path: `${p}.followCursor`, label: 'Seguir o cursor', hint: 'Ligado: o zoom acompanha o cursor. Desligado: fica parado no centro escolhido.' },
        { kind: 'slider', path: `${p}.x`, label: 'Centro horizontal', min: 0, max: 100, step: 0.5, scale: 100, unit: '%', when: (s) => !s.zoom.manual[idx]?.followCursor },
        { kind: 'slider', path: `${p}.y`, label: 'Centro vertical', min: 0, max: 100, step: 0.5, scale: 100, unit: '%', when: (s) => !s.zoom.manual[idx]?.followCursor },
        { kind: 'custom', render: () => h('div.row', h('span.small.muted', { style: 'flex:1' }, 'Dica: com o zoom selecionado, clique na prévia para escolher o centro.'), btn('Excluir', { icon: 'trash', cls: 'sm danger', onclick: () => deleteSelection() })) },
      ],
    };
    return renderSections([sec], binding, collapsed, syncs, 'keyframe');
  }

  function renderInspector(): void {
    tabsEl.replaceChildren(...TABS.map(([k, ic, label]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(k === tab), onclick: () => { tab = k; renderInspector(); timeline.render(); } }, icon(ic), label)));
    const scroll = inspBody.scrollTop;
    // rebuilding must not drop keyboard focus: give it back to the same control
    const focused = inspBody.contains(document.activeElement) ? { label: document.activeElement!.getAttribute('aria-label'), type: document.activeElement!.getAttribute('type') } : null;
    lastRendered = shapeKey();
    syncs = [];
    inspBody.replaceChildren();
    if (store.project.manifest.recording.screen.backend === 'cursor-only' && (tab === 'cursor' || tab === 'clicks')) inspBody.append(notice('Gravação só do mouse: a tela não foi gravada (o fundo cinza é só referência). Ajuste o cursor e os cliques aqui; a exportação sai com fundo transparente, no tamanho da tela.'));
    timeline.marks = [];
    if (tab === 'cuts') {
      inspBody.append(cuts.render(syncs, collapsed));
      timeline.marks = cuts.quiet();
      inspBody.scrollTop = scroll;
      return;
    }
    const isCursorOnly = rec.screen.backend === 'cursor-only';
    if (tab === 'notes' && isCursorOnly) inspBody.append(notice('Gravação só do mouse: a exportação leva apenas o cursor e os cliques, então as anotações não saem no arquivo.'));
    const sections = { notes: tab === 'notes' ? noteSections(store, { selected: () => (timeline.sel.kind === 'annotation' ? timeline.sel.id : null), select: selectNote, add: addNote, remove: deleteSelection, now: srcNow }, syncs) : [], canvas: CANVAS, cursor: CURSOR, clicks: CLICKS, zoom: isCursorOnly ? ZOOM : [...CAMERA3D, ...ZOOM], webcam: WEBCAM, audio: AUDIO }[tab];
    if (tab === 'canvas') {
      const bg = store.edit.canvas.background;
      if (bg.kind === 'image') inspBody.append(notice(bg.imageDataUrl ? 'Imagem de fundo carregada.' : 'Escolha uma imagem para o fundo.', btn(bg.imageDataUrl ? 'Trocar imagem' : 'Escolher imagem', { icon: 'canvas', cls: 'sm', onclick: async () => { const f = await window.smoove.files.pick('image'); if (f) store.update((e) => { e.canvas.background.imageDataUrl = f.url; }); } })));
    }
    if (tab === 'cursor' && store.edit.cursor.shape === 'image') {
      inspBody.append(notice('Cursor com imagem própria (PNG com transparência; a ponta fica no canto superior esquerdo).', btn('Escolher imagem', { icon: 'canvas', cls: 'sm', onclick: async () => { const f = await window.smoove.files.pick('image'); if (f) store.update((e) => { e.cursor.imageDataUrl = f.url; }); } })));
    }
    if (tab === 'cursor' && (store.project.manifest.recording.inputRate ?? 1) === 0) inspBody.append(notice('O movimento do mouse não foi registrado nesta gravação.'));
    if (tab === 'zoom') { const kp = keyframePanel(); if (kp) inspBody.append(kp); }
    if (tab === 'webcam') {
      if (!rec.webcam) { inspBody.append(notice('Esta gravação não tem webcam. Escolha uma câmera na tela Gravar para usar estes recursos.')); }
      else {
        if (store.edit.webcam.faceTracking.enabled && !store.project.face.length) inspBody.append(notice('O rastreamento de rosto precisa da análise da webcam.', btn('Analisar agora', { icon: 'crosshair', cls: 'sm', onclick: () => void runFaces() })));
        if (store.edit.webcam.voiceZoom.enabled && !store.project.vad) inspBody.append(notice('O zoom ao falar precisa da detecção de voz do microfone.'));
      }
    }
    if (tab === 'audio') {
      const mus = store.edit.audio.music;
      inspBody.append(notice(mus.file ? `Música: ${mus.file.split(/[\\/]/).pop()}` : 'Adicione uma trilha de música (MP3, WAV, OGG, M4A, FLAC).',
        h('div.row', btn(mus.file ? 'Trocar música' : 'Escolher música', { icon: 'music', cls: 'sm', onclick: async () => {
          const f = await window.smoove.files.pick('audio');
          if (!f) return;
          store.urls.music = f.url;
          store.update((e) => { e.audio.music.file = f.path; e.audio.music.enabled = true; });
          player.attachAudio('music');
        } }), mus.file ? btn('Remover', { cls: 'sm ghost', onclick: () => { store.urls.music = null; store.update((e) => { e.audio.music.file = undefined; e.audio.music.enabled = false; }); player.attachAudio('music'); } }) : null)));
      if (!rec.mic) inspBody.append(notice('Sem microfone nesta gravação.'));
      if (!rec.system) inspBody.append(notice('Sem áudio do sistema nesta gravação.'));
      if (rec.mic || rec.webcam || rec.system) inspBody.append(syncPanel());
    }
    inspBody.append(renderSections(sections, binding, collapsed, syncs, tab));
    inspBody.scrollTop = scroll;
    if (focused?.label) [...inspBody.querySelectorAll<HTMLElement>('[aria-label]')].find((x) => x.getAttribute('aria-label') === focused.label && x.getAttribute('type') === focused.type)?.focus({ preventScroll: true });
  }

  /** Manual A/V sync nudge per captured stream (stored as stream offset). */
  function syncPanel(): HTMLElement {
    const kinds = (['mic', 'system', 'webcam'] as const).filter((k) => rec[k]);
    const names = { mic: 'Microfone', system: 'Sistema', webcam: 'Webcam' };
    const sec = h('section.section', h('div.section-head', h('h3', 'Sincronia')), h('p.small.muted', 'Ajuste fino se algum áudio ou a webcam estiver adiantado ou atrasado em relação à tela. Valores positivos atrasam; negativos adiantam.'));
    for (const k of kinds) {
      // stored offset is added to the stream's own time, so a positive one makes it play EARLIER
      const cur = -Math.round((rec[k]!.offset ?? 0) * 1000) || 0;
      const input = h('input', { type: 'number', step: 10, min: -2000, max: 2000, value: String(cur), style: 'width:90px' });
      input.addEventListener('change', async () => {
        const v = -Math.max(-2000, Math.min(2000, Number(input.value) || 0)) / 1000 || 0;
        rec[k]!.offset = v;
        await window.smoove.projects.setOffset(store.dir, k, v);
        store.setProject({});
        player.request();
      });
      sec.append(h('div.field', h('label', names[k]), h('div.row', input, h('span.small.muted', 'ms'))));
    }
    return sec;
  }

  // ---------------------------------------------------------------- analysis
  let vadKey = JSON.stringify(store.edit.vad);
  let vadTimer: ReturnType<typeof setTimeout> | null = null;
  async function runVad(): Promise<void> {
    if (!rec.mic) return;
    analysisBar.hidden = false;
    analysisBar.replaceChildren(icon('mic'), 'Detectando fala…', h('div.progress.indeterminate', h('div')));
    try {
      const v = await analyzeVoice(store.project, store.edit.vad);
      if (v) { await window.smoove.projects.saveTrack(store.dir, 'vad', v); store.setProject({ vad: v }); }
      analysisBar.hidden = true;
    } catch (e) { analysisBar.replaceChildren(icon('warn'), `Detecção de voz falhou: ${errorText(e)}`); }
  }
  const faceSignal = { cancelled: false };
  async function runFaces(): Promise<void> {
    if (!rec.webcam || !store.urls.webcam) return;
    analysisBar.hidden = false;
    const bar = h('div.progress', h('div'));
    analysisBar.replaceChildren(icon('crosshair'), 'Localizando o rosto na webcam…', bar);
    try {
      const f = await analyzeFaces(store.project, store.urls.webcam, (x) => { (bar.firstElementChild as HTMLElement).style.width = `${x * 100}%`; }, faceSignal);
      if (faceSignal.cancelled) return;
      await window.smoove.projects.saveTrack(store.dir, 'face', f);
      store.setProject({ face: f });
      analysisBar.hidden = true;
      if (!f.length) toast('Nenhum rosto encontrado na webcam.');
    } catch (e) { analysisBar.replaceChildren(icon('warn'), errorText(e)); }
  }

  // ---------------------------------------------------------------- store → view
  // What decides WHICH controls and notices exist. Values that only move a slider stay
  // out: rebuilding the panel for them would kill the drag; they are synced in place.
  function shapeKey(): string {
    const a = store.edit.audio;
    const zc = store.edit.zoom.click;
    return JSON.stringify([tab, matchCursorStyle(store.edit.cursor), !!store.edit.canvas.background.imageDataUrl, store.edit.canvas.aspect, store.edit.annotations.map((a) => [a.id, a.hide]), store.edit.canvas.background.kind, store.edit.cursor.shape, store.edit.cursor.visible,
      store.edit.camera3d.enabled, store.edit.camera3d.mode, store.edit.zoom.enabled, store.edit.zoom.motion.enabled, [zc.enabled, zc.left.enabled, zc.right.enabled, zc.middle.enabled, zc.double.enabled], store.edit.zoom.idle.enabled, store.edit.zoom.idle.action, store.edit.webcam.enabled,
      store.edit.webcam.shape, store.edit.webcam.background.mode, store.edit.webcam.border.enabled, store.edit.webcam.shadow.enabled, store.edit.webcam.faceTracking.enabled,
      store.edit.webcam.voiceZoom.enabled, store.edit.webcam.voiceGlow.enabled, [a.mic.enabled, a.system.enabled, a.music.enabled, a.music.file], store.edit.cursor.clickLeft.effect, store.edit.cursor.clickRight.effect,
      store.edit.cursor.clickMiddle.effect, store.edit.cursor.sound.enabled, store.edit.cursor.shadow.enabled, store.edit.cursor.glow.enabled, store.edit.canvas.shadow.enabled,
      store.edit.canvas.inset.enabled, store.edit.zoom.manual.map((k) => [k.id, k.followCursor]), timeline.sel, store.project.face.length, !!store.project.vad]);
  }
  // an analysis can end while a slider is held: rebuild only after it is released
  let holding = false;
  let rebuildLater = false;
  inspBody.addEventListener('pointerdown', (e) => { holding = !!(e.target as HTMLElement).closest('input[type=range]'); });
  const release = () => {
    if (!holding) return;
    holding = false;
    // after the slider's own 'change' event, which saves the value
    setTimeout(() => { if (rebuildLater && !holding) { rebuildLater = false; renderInspector(); } }, 0);
  };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
  const unsub = store.subscribe((why) => {
    if (why === 'project' && holding) rebuildLater = true;
    else if (why === 'project' || why === 'history') renderInspector();
    else if (why === 'edit') { if (shapeKey() !== lastRendered) renderInspector(); else for (const f of syncs) f(); }
    if (tab === 'cuts') timeline.marks = cuts.quiet();
    player.request();
    queueMicrotask(() => { timeline.camera = player.camera; timeline.render(); syncToolbar(); });
    const k = JSON.stringify(store.edit.vad);
    if (k !== vadKey) { vadKey = k; if (vadTimer) clearTimeout(vadTimer); vadTimer = setTimeout(() => void runVad(), 900); }
  });

  // click on preview → centre of the selected manual zoom
  canvas.addEventListener('click', (e) => {
    if (timeline.sel.kind !== 'keyframe') return;
    const idx = store.edit.zoom.manual.findIndex((k) => k.id === timeline.sel.id);
    const pos = player.previewToSource(e.offsetX / canvas.clientWidth, e.offsetY / canvas.clientHeight);
    if (idx >= 0 && pos) store.update((ed) => { ed.zoom.manual[idx].x = pos.x; ed.zoom.manual[idx].y = pos.y; });
  });

  // ---------------------------------------------------------------- keys
  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest('dialog, textarea, input[type=text], input[type=number]')) return;
    const mod = e.ctrlKey || e.metaKey;
    // sliders, switches and lists keep focus after a click: leave them only the keys they use themselves
    if (!mod && t.closest('select')) return;
    if (t.closest('input[type=range]') && /^(Arrow|Home|End|Page)/.test(e.key)) return;
    if (t.closest('input[type=checkbox], input[type=color]') && (e.key === ' ' || e.key === 'Enter')) return;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) store.redo(); else store.undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); store.redo(); return; }
    if (mod) return;
    switch (e.key) {
      case ' ': e.preventDefault(); player.toggle(); break;
      case 'ArrowLeft': e.preventDefault(); if (e.shiftKey) player.seek(player.outT - 1); else player.step(-1); break;
      case 'ArrowRight': e.preventDefault(); if (e.shiftKey) player.seek(player.outT + 1); else player.step(1); break;
      case 'Home': player.seek(0); break;
      case 'End': player.seek(player.duration); break;
      case 's': case 'S': split(); break;
      case 'z': case 'Z': addKeyframe(); break;
      case 'Delete': case 'Backspace': deleteSelection(); break;
      case 'Escape': timeline.sel = { kind: null, id: null }; timeline.render(); renderInspector(); syncToolbar(); overlay.update(); break;
      default: return;
    }
  };
  window.addEventListener('keydown', onKey);

  const el = h('div.editor', stage, inspector, timelineWrap);
  renderInspector();
  void (async () => {
    try {
      await player.load();
      loading.remove();
      timeline.camera = player.camera;
      requestAnimationFrame(() => { timeline.fit(); syncToolbar(); player.onTime?.(0); });
      for (const k of ['mic', 'system'] as const) {
        const s = rec[k];
        if (s) window.smoove.analysis.peaks(store.dir, s.file).then((d) => timeline.setPeaks(k, d)).catch((e) => console.warn('waveform', errorText(e)));
      }
      const missing: HTMLElement[] = [];
      if (rec.mic && !store.project.vad) missing.push(btn('Detectar fala', { icon: 'mic', cls: 'sm', onclick: () => void runVad() }));
      if (rec.webcam && !store.project.face.length && store.edit.webcam.faceTracking.enabled) missing.push(btn('Localizar rosto', { icon: 'crosshair', cls: 'sm', onclick: () => void runFaces() }));
      if (missing.length) { analysisBar.hidden = false; analysisBar.replaceChildren(icon('info'), 'Análises pendentes para esta gravação:', ...missing); }
    } catch (e) {
      loading.replaceChildren(h('div.notice.error', icon('warn'), `Não foi possível abrir o vídeo: ${errorText(e)}`));
    }
  })();

  return {
    el,
    dispose: () => { faceSignal.cancelled = true; unsub(); window.removeEventListener('keydown', onKey); window.removeEventListener('pointerup', release); window.removeEventListener('pointercancel', release); player.dispose(); void store.flush(); },
    onHotkey: () => false,
  };
}
