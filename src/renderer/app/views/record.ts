import { h, btn, icon, toast, errorText, fmtTime } from '../ui';
import type { AppCtx, View } from '../main';
import { DeviceCapture, levelMeter, openCamera, deviceError } from '../capture';
import { applyPresetToEdit, type Preset } from '@core/project/presets';
import { analyzeVoice, analyzeFaces } from '../../analysis/run';
import { fpsField, captureFpsHint } from '../fps';

interface SourceItem { id: string; name: string; displayId: string; kind: 'display' | 'window'; thumbnail: string; icon: string }
type Spec = { kind: 'display'; displayId: string; label: string; sourceId: string } | { kind: 'window'; sourceId: string; label: string } | { kind: 'region'; rect: { x: number; y: number; w: number; h: number }; label: string };

export function recordView(ctx: AppCtx): View {
  const el = h('div.page');
  let settings: any;
  let presets: Preset[] = [];
  let presetId = '';
  let spec: Spec | null = null;
  // refresh rate of the screens, for the fps hints
  let displays: Array<{ id: string; primary: boolean; refreshRate: number }> = [];
  const displayHz = (): number => {
    const sp = spec;
    const d = sp?.kind === 'display' ? displays.find((x) => x.id === String(sp.displayId)) : displays.find((x) => x.primary);
    return d?.refreshRate ?? 0;
  };
  void window.smoove.app.info().then((i: { displays?: typeof displays }) => { displays = i.displays ?? []; if (state === 'idle' && side.isConnected) renderSide(); });
  let sourceTab: 'display' | 'window' = 'display';
  let sources: SourceItem[] = [];
  let devices: MediaDeviceInfo[] = [];
  let camPreview: MediaStream | null = null;
  let micPreview: MediaStream | null = null;
  let stopMeter: (() => void) | null = null;
  let state: 'idle' | 'countdown' | 'starting' | 'recording' | 'paused' | 'stopping' = 'idle';
  let cap: DeviceCapture | null = null;
  let elapsed = 0;
  let lastTick = 0;
  let timer = 0;
  let livePrev: MediaStream | null = null;
  let disposed = false;
  let switching = false;      // pause/resume in progress
  let take = 0;               // identifies the current start(): cancelling bumps it
  let camSeq = 0;             // only the latest camera/mic request may keep its stream
  let micSeq = 0;
  // capture lost for good: finish with what was recorded (never abort, that deletes the project)
  let lost = false;           // it was lost before the take finished starting: stop() runs right after
  const offFatal = window.smoove.rec.onFatal((msg) => { toast(`A gravação parou: ${msg}`, 'error'); if (state === 'starting') lost = true; else void stop(); });
  const onDevices = () => void (async () => { if (state !== 'idle' || !settings) return; await loadDevices(); if (state === 'idle' && side.isConnected) renderSide(); })();
  navigator.mediaDevices.addEventListener('devicechange', onDevices);

  const sourceGrid = h('div.sources');
  const side = h('aside.surface.rec-panel');
  const body = h('div.record-grid', h('div', h('div.row', { style: 'margin-bottom:12px' }), sourceGrid), side);

  function saveRec(patch: Record<string, unknown>): void {
    Object.assign(settings.recording, patch);
    void window.smoove.settings.update({ recording: patch });
  }

  // ------------------------------------------------------------------ sources
  async function loadSources(): Promise<void> {
    sourceGrid.replaceChildren(h('div.muted', 'Procurando telas e janelas…'));
    try { sources = (await window.smoove.sources.list()) as SourceItem[]; } catch (e) { sourceGrid.replaceChildren(h('div.notice.error', icon('warn'), errorText(e))); return; }
    if (!spec) { const d = sources.find((s) => s.kind === 'display'); if (d) spec = { kind: 'display', displayId: d.displayId, label: d.name, sourceId: d.id }; }
    renderSources();
  }
  function renderSources(): void {
    const tabs = body.firstElementChild!.firstElementChild as HTMLElement;
    tabs.replaceChildren(
      h('div.btn-group', { role: 'tablist' },
        h('button.btn.sm', { type: 'button', 'aria-pressed': String(sourceTab === 'display'), onclick: () => { sourceTab = 'display'; renderSources(); } }, icon('monitor'), 'Telas'),
        h('button.btn.sm', { type: 'button', 'aria-pressed': String(sourceTab === 'window'), onclick: () => { sourceTab = 'window'; renderSources(); } }, icon('window'), 'Janelas')),
      btn('Selecionar região', { icon: 'region', cls: 'sm', onclick: pickRegion }),
      h('div.spacer'),
      btn(null, { icon: 'refresh', cls: 'ghost sm', title: 'Atualizar lista', onclick: () => void loadSources() }));
    sourceGrid.replaceChildren();
    if (spec?.kind === 'region') {
      const r = spec.rect;
      sourceGrid.append(h('button.source', { type: 'button', 'aria-pressed': 'true' }, h('div.ph', icon('region')), h('div.src-name', h('span', `Região ${r.w}×${r.h} em (${r.x}, ${r.y})`))));
    }
    const list = sources.filter((s) => s.kind === sourceTab);
    if (!list.length) sourceGrid.append(h('div.muted', sourceTab === 'window' ? 'Nenhuma janela disponível para captura.' : 'Nenhuma tela encontrada.'));
    for (const s of list) {
      const selected = (spec?.kind === 'display' && spec.sourceId === s.id) || (spec?.kind === 'window' && spec.sourceId === s.id);
      sourceGrid.append(h('button.source', {
        type: 'button', 'aria-pressed': String(selected), title: s.name,
        onclick: () => { spec = s.kind === 'display' ? { kind: 'display', displayId: s.displayId, label: s.name, sourceId: s.id } : { kind: 'window', sourceId: s.id, label: s.name }; renderSources(); },
      }, s.thumbnail ? h('img', { src: s.thumbnail, alt: '' }) : h('div.ph', icon(s.kind === 'display' ? 'monitor' : 'window')),
      h('div.src-name', s.icon ? h('img', { src: s.icon, alt: '' }) : null, h('span', s.name))));
    }
  }
  async function pickRegion(): Promise<void> {
    const r = await window.smoove.region.pick();
    if (r) { spec = { kind: 'region', rect: r, label: `Região ${r.w}×${r.h}` }; renderSources(); }
  }

  // ------------------------------------------------------------------ devices
  async function loadDevices(): Promise<void> {
    try { devices = await navigator.mediaDevices.enumerateDevices(); } catch { devices = []; }
    // labels are empty until permission was granted once
    if (devices.some((d) => (d.kind === 'videoinput' || d.kind === 'audioinput') && !d.label)) {
      try { const s = await navigator.mediaDevices.getUserMedia({ audio: true, video: devices.some((d) => d.kind === 'videoinput') }); s.getTracks().forEach((t) => t.stop()); devices = await navigator.mediaDevices.enumerateDevices(); } catch { /* user declined */ }
    }
  }
  async function previewCam(): Promise<void> {
    const seq = ++camSeq;
    camPreview?.getTracks().forEach((t) => t.stop());
    camPreview = null;
    if (!settings.recording.webcamId || disposed) return;
    try {
      const s = await openCamera({ deviceId: { exact: settings.recording.webcamId }, width: { ideal: 640 } });
      // left the screen, started recording or picked another camera meanwhile: don't keep it open
      if (seq !== camSeq) s.getTracks().forEach((t) => t.stop()); else camPreview = s;
    } catch (e) { if (seq === camSeq) toast(`Webcam: ${deviceError(e)}`, 'error'); }
  }
  async function previewMic(meter: HTMLElement): Promise<void> {
    const seq = ++micSeq;
    stopMeter?.(); stopMeter = null;
    micPreview?.getTracks().forEach((t) => t.stop());
    micPreview = null;
    if (!settings.recording.micId || disposed) return;
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: settings.recording.micId } } });
      if (seq !== micSeq) { s.getTracks().forEach((t) => t.stop()); return; }
      micPreview = s;
      stopMeter = levelMeter(micPreview, (v) => { (meter.firstElementChild as HTMLElement).style.width = `${v * 100}%`; });
    } catch (e) { if (seq === micSeq) toast(`Microfone: ${deviceError(e)}`, 'error'); }
  }
  function releasePreviews(): void {
    camSeq++; micSeq++;
    stopMeter?.(); stopMeter = null;
    camPreview?.getTracks().forEach((t) => t.stop()); camPreview = null;
    micPreview?.getTracks().forEach((t) => t.stop()); micPreview = null;
  }

  // ------------------------------------------------------------------ side panel
  function renderSide(): void {
    const r = settings.recording;
    const cams = devices.filter((d) => d.kind === 'videoinput');
    const mics = devices.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications');
    const camVideo = h('video.cam-preview', { autoplay: true, muted: true, playsInline: true });
    const meter = h('div.meter', { 'aria-label': 'Nível do microfone' }, h('div'));
    const select = (label: string, value: string, opts: Array<[string, string]>, on: (v: string) => void) => {
      const s = h('select', { 'aria-label': label, onchange: () => on(s.value) }, ...opts.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
      return h('div.field', h('label', label), s);
    };
    const seg = (label: string, value: unknown, opts: Array<[unknown, string]>, on: (v: any) => void) =>
      h('div.field', h('div.label', label), h('div.btn-group', ...opts.map(([v, l]) => h('button.btn.sm', { type: 'button', 'aria-pressed': String(v === value), onclick: () => { on(v); renderSide(); } }, l))));
    const toggle = (label: string, value: boolean, on: (v: boolean) => void) => {
      const i = h('input', { type: 'checkbox', checked: value, onchange: () => on(i.checked) });
      return h('div.field', h('div.label', label), h('label.switch', i, h('span')));
    };
    side.replaceChildren(...[
      select('Predefinição', presetId, [['', 'Nenhuma'], ...presets.map((p) => [p.id, p.name] as [string, string])], (v) => {
        presetId = v;
        const p = presets.find((x) => x.id === v);
        if (p?.recording) saveRec(p.recording as Record<string, unknown>);
        renderSide();
      }),
      toggle('Gravar só o mouse', !!r.cursorOnly, (v) => { saveRec({ cursorOnly: v }); renderSide(); }),
      r.cursorOnly ? h('p.small.muted.hint', 'Grava só o movimento e os cliques do mouse, sem capturar a tela: fica bem mais leve. Na exportação sai só o cursor com fundo transparente (ProRes 4444 ou WebM), no tamanho e na posição da tela, para colocar por cima de outra gravação (OBS, por exemplo) e sincronizar no seu editor.') : null,
      h('div.field', h('div.label', 'Quadros por segundo'), fpsField(r.fps, [24, 30, 60, ...(displayHz() >= 120 ? [120] : []), ...(displayHz() >= 240 ? [240] : []), displayHz()], (v) => { saveRec({ fps: v }); renderSide(); })),
      h('p.small.muted.hint', captureFpsHint(r.fps, displayHz(), !!r.cursorOnly)),
      r.cursorOnly ? null : seg('Resolução', r.scale, [[1, '100%'], [0.75, '75%'], [0.5, '50%']], (v) => saveRec({ scale: v })),
      r.cursorOnly ? null : select('Webcam', r.webcamId, [['', 'Sem webcam'], ...cams.map((d, i) => [d.deviceId, d.label || `Câmera ${i + 1}`] as [string, string])], async (v) => { saveRec({ webcamId: v }); await previewCam(); renderSide(); }),
      r.webcamId && !r.cursorOnly ? seg('Qualidade da webcam', r.webcamQuality, [['720p', '720p'], ['1080p', '1080p']], (v) => saveRec({ webcamQuality: v })) : null,
      r.webcamId && camPreview && !r.cursorOnly ? camVideo : null,
      r.cursorOnly ? null : select('Microfone', r.micId, [['', 'Sem microfone'], ...mics.map((d, i) => [d.deviceId, d.label || `Microfone ${i + 1}`] as [string, string])], async (v) => { saveRec({ micId: v }); renderSide(); }),
      r.micId && !r.cursorOnly ? meter : null,
      r.cursorOnly ? null : toggle('Áudio do sistema', r.includeSystemAudio, (v) => saveRec({ includeSystemAudio: v })),
      seg('Contagem regressiva', r.countdown, [[0, 'Não'], [3, '3 s'], [5, '5 s']], (v) => saveRec({ countdown: v })),
      r.cursorOnly ? null : toggle('Prévia ao vivo da captura', r.livePreview, (v) => saveRec({ livePreview: v })),
      h('div.row.small.muted', icon('keyboard'), 'Atalhos: ', h('span.kbd', settings.hotkeys.toggleRecord.replace('CommandOrControl', 'Ctrl')), ' gravar/parar, ', h('span.kbd', settings.hotkeys.togglePause.replace('CommandOrControl', 'Ctrl')), ' pausar'),
      btn('Começar a gravar', { icon: 'record', cls: 'record lg', onclick: () => void start() }),
    ].filter((x) => !!x) as HTMLElement[]);
    if (camPreview) camVideo.srcObject = camPreview;
    if (r.micId && !r.cursorOnly) void previewMic(meter);
  }

  // ------------------------------------------------------------------ recording
  function renderRecording(): void {
    const time = h('div.rec-time.tc', fmtTime(elapsed / 1000));
    const live = state === 'recording';
    const preview = livePrev ? h('video', { autoplay: true, muted: true, style: 'max-width:640px;width:100%;border-radius:8px;background:#000' }) : null;
    if (preview && livePrev) (preview as HTMLVideoElement).srcObject = livePrev;
    el.replaceChildren(h('div.recording-state',
      h('div.row', h('span.rec-dot', { class: live ? 'live' : '' }), h('b', state === 'paused' ? 'Pausado' : state === 'stopping' ? 'Finalizando…' : state === 'starting' ? 'Preparando a captura…' : 'Gravando'), h('span.muted', spec?.label ?? '')),
      time,
      preview, preview ? h('div.small.muted', 'Prévia da captura, sem efeitos. Os efeitos são aplicados no editor.') : null,
      state === 'stopping' || state === 'starting' ? h('div.progress.indeterminate', { style: 'width:240px' }, h('div')) : h('div.row',
        state === 'paused' ? btn('Continuar', { icon: 'play', cls: 'primary', onclick: () => void togglePause() }) : btn('Pausar', { icon: 'pause', onclick: () => void togglePause() }),
        btn('Parar e editar', { icon: 'stop', cls: 'record', onclick: () => void stop() }),
        btn('Cancelar', { cls: 'ghost', onclick: () => void abort() })),
    ));
    const tick = () => {
      if (state === 'recording') { const now = performance.now(); elapsed += now - lastTick; lastTick = now; }
      time.textContent = fmtTime(elapsed / 1000);
      if (state === 'recording' || state === 'paused') timer = requestAnimationFrame(tick);
    };
    cancelAnimationFrame(timer);
    lastTick = performance.now();
    timer = requestAnimationFrame(tick);
  }

  /** False when Esc or the cancel shortcut stopped it. */
  async function countdown(n: number, mine: number): Promise<boolean> {
    if (n <= 0) return true;
    const ov = h('div.countdown', { role: 'timer' }, String(n));
    let cancelled = false;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') cancelled = true; };
    window.addEventListener('keydown', esc);
    document.body.append(ov);
    for (let left = n * 10; left > 0 && !cancelled && mine === take; left--) { ov.textContent = String(Math.ceil(left / 10)); await new Promise((r) => setTimeout(r, 100)); }
    ov.remove();
    window.removeEventListener('keydown', esc);
    return !cancelled && mine === take;
  }

  async function start(): Promise<void> {
    await ready; // the global shortcut can arrive before the screen has loaded
    if (state !== 'idle' || disposed) return;
    if (!spec) { toast('Escolha uma tela, janela ou região.'); return; }
    releasePreviews();
    ctx.busy = true;
    state = 'countdown';
    const mine = ++take;
    const my = cap = new DeviceCapture();
    let recording = false; // main process has an open session
    try {
      const r = settings.recording;
      const only = !!r.cursorOnly;
      await my.open({ webcamId: only ? null : r.webcamId || null, micId: only ? null : r.micId || null, systemAudio: !only && r.includeSystemAudio, webcamQuality: r.webcamQuality === '1080p' ? '1080p' : '720p' });
      if (mine !== take) { my.abort(); return; }
      for (const w of my.warnings) toast(w, 'error');
      if (!(await countdown(r.countdown, mine))) { my.abort(); if (mine === take) backToIdle(); return; }
      state = 'starting';
      lost = false;
      elapsed = 0;
      renderRecording();
      const s = spec;
      const source = s.kind === 'display' ? { kind: 'display', displayId: s.displayId, label: s.label } : s;
      const stamp = new Date().toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '');
      await window.smoove.rec.start({ source, fps: r.fps, scale: r.scale, backend: r.captureBackend, name: only ? `Mouse ${stamp}` : `Gravação ${stamp}`, cursorOnly: only });
      recording = true;
      if (mine === take) await my.start((kind) => toast(`${kind === 'webcam' ? 'A webcam' : kind === 'mic' ? 'O microfone' : 'O áudio do sistema'} foi desconectado. A gravação continua sem ele.`, 'error'));
      // cancelled while the capture was starting
      if (mine !== take) { my.abort(); await window.smoove.rec.cancel().catch(() => undefined); return; }
      state = 'recording';
      if (lost) { await stop(); return; }
      if (!only && r.livePreview && (s.kind === 'display' || s.kind === 'window')) {
        try {
          livePrev = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: s.sourceId, maxWidth: 960, maxHeight: 540, maxFrameRate: 10 } } as unknown as MediaTrackConstraints });
        } catch { livePrev = null; }
      }
      renderRecording();
    } catch (e) {
      my.abort();
      // without this the main process would keep recording and refuse the next take
      if (recording) await window.smoove.rec.cancel().catch(() => undefined);
      if (mine !== take) return;
      toast(`Não foi possível começar: ${errorText(e)}`, 'error');
      backToIdle();
    }
  }

  /** Back to the setup screen, with the camera preview the recording had taken over. */
  function backToIdle(): void {
    cap = null; state = 'idle'; ctx.busy = false;
    render();
    void previewCam().then(() => { if (state === 'idle' && !disposed) renderSide(); });
  }

  async function togglePause(): Promise<void> {
    if (switching || (state !== 'recording' && state !== 'paused')) return;
    switching = true;
    const was = state;
    try {
      if (was === 'recording') { await window.smoove.rec.pause(); cap?.pause(); } else { await window.smoove.rec.resume(); cap?.resume(); }
      if (state === was) state = was === 'recording' ? 'paused' : 'recording';
    } catch (e) { toast(`Não foi possível ${was === 'recording' ? 'pausar' : 'continuar'}: ${errorText(e)}`, 'error'); }
    switching = false;
    if (state === 'recording' || state === 'paused') renderRecording();
  }

  async function stop(): Promise<void> {
    if (state !== 'recording' && state !== 'paused') return;
    state = 'stopping';
    renderRecording();
    livePrev?.getTracks().forEach((t) => t.stop()); livePrev = null;
    try {
      const media = cap ? await cap.stop() : [];
      cap = null;
      const res = await window.smoove.rec.stop(media);
      ctx.busy = false;
      state = 'idle';
      await postProcess(res.dir);
    } catch (e) {
      ctx.busy = false; state = 'idle';
      toast(`Falha ao finalizar: ${errorText(e)}. Os arquivos ficaram na pasta do projeto e podem ser recuperados pela tela inicial.`, 'error');
      render();
    }
  }

  async function abort(): Promise<void> {
    livePrev?.getTracks().forEach((t) => t.stop()); livePrev = null;
    take++;
    cap?.abort(); cap = null;
    await window.smoove.rec.cancel().catch(() => undefined);
    backToIdle();
  }

  /** Apply the chosen preset, run local analysis, open the editor. */
  async function postProcess(dir: string): Promise<void> {
    const status = h('div.muted', 'Analisando a gravação…');
    const bar = h('div.progress', { style: 'width:320px' }, h('div'));
    el.replaceChildren(h('div.recording-state', h('h1', 'Quase pronto'), status, bar));
    const { project, urls } = await window.smoove.projects.load(dir);
    const preset = presets.find((p) => p.id === presetId);
    if (preset) {
      const edit = applyPresetToEdit(project.manifest.edit, preset);
      await window.smoove.projects.saveEdit(dir, edit);
      if (preset.export) await window.smoove.settings.update({ export: preset.export });
    }
    const set = (f: number) => { (bar.firstElementChild as HTMLElement).style.width = `${Math.round(f * 100)}%`; };
    if (project.manifest.recording.mic) {
      status.textContent = 'Detectando fala no microfone…';
      try { const v = await analyzeVoice(project, (preset ? applyPresetToEdit(project.manifest.edit, preset) : project.manifest.edit).vad); if (v) await window.smoove.projects.saveTrack(dir, 'vad', v); }
      catch (e) { toast(`Detecção de voz falhou: ${errorText(e)}`, 'error'); }
      set(0.3);
    }
    if (project.manifest.recording.webcam && urls.webcam && settings.privacy.analyzeFacesLocally) {
      status.textContent = 'Localizando o rosto na webcam…';
      try { const f = await analyzeFaces(project, urls.webcam, (x) => set(0.3 + x * 0.7)); await window.smoove.projects.saveTrack(dir, 'face', f); }
      catch (e) { toast(`Rastreamento de rosto indisponível: ${errorText(e)}`, 'error'); }
    }
    set(1);
    await ctx.openProject(dir);
  }

  function render(): void {
    el.replaceChildren(h('h1', 'Nova gravação'), h('p.lede', 'Escolha o que gravar. Cursor e cliques são registrados separadamente, para você ajustar o visual depois sem regravar.'), body);
    renderSources();
    renderSide();
  }

  const ready = (async () => {
    settings = await window.smoove.settings.get();
    presets = await window.smoove.presets.list();
    await loadDevices();
    if (settings.recording.webcamId && !devices.some((d) => d.deviceId === settings.recording.webcamId)) settings.recording.webcamId = '';
    if (settings.recording.micId && !devices.some((d) => d.deviceId === settings.recording.micId)) settings.recording.micId = '';
    if (disposed) return;
    render();
    // the screen shows right away; the camera can take a few seconds to open
    void previewCam().then(() => { if (state === 'idle' && !disposed) renderSide(); });
    await loadSources();
  })();

  return {
    el,
    dispose: () => { disposed = true; navigator.mediaDevices.removeEventListener('devicechange', onDevices); releasePreviews(); cancelAnimationFrame(timer); offFatal(); livePrev?.getTracks().forEach((t) => t.stop()); },
    onHotkey: (a) => {
      if (a === 'toggleRecord') { if (state === 'idle') void start(); else void stop(); return true; }
      if (a === 'togglePause') { void togglePause(); return true; }
      // 'stopping': the take is being saved, cancelling now would delete it
      if (a === 'cancel') { if (state !== 'idle' && state !== 'stopping') void abort(); return true; }
      return false;
    },
  };
}
