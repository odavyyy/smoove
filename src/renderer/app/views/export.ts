import { h, btn, icon, toast, errorText, fmtTime, fmtBytes } from '../ui';
import type { AppCtx, View } from '../main';
import { renderSections, objectBinding, type Section } from '../controls';
import { CODEC_CONTAINERS, CONTAINER_AUDIO, QUALITY_PROFILES, suggestedBitrate, even, type Codec, type ExportSettings } from '@core/export/encoders';
import { outputSize } from '../../render/scene';
import { fpsField } from '../fps';
import { totalOut } from '@core/time/timeline';
import type { ExportProgress } from '@shared/ipc';

let lastProgress: ExportProgress | null = null;
let running = false;
window.smoove.export.onProgress((p) => {
  // the final event comes from the worker without resource metrics: keep the last ones
  const prev = lastProgress?.jobId === p.jobId ? lastProgress : null;
  lastProgress = { ...p, cpuPercent: p.cpuPercent ?? prev?.cpuPercent, memMB: p.memMB ?? prev?.memMB, gpu: p.gpu ?? prev?.gpu };
  running = !['done', 'error', 'cancelled'].includes(p.phase);
});

const CODEC_LABEL: Record<Codec, string> = { h264: 'H.264', hevc: 'HEVC (H.265)', av1: 'AV1', vp9: 'VP9', prores: 'ProRes', gif: 'GIF' };
const RES: Array<[string, number]> = [['original', 0], ['720p', 720], ['1080p', 1080], ['1440p', 1440], ['4K', 2160], ['custom', -1]];
const PHASE: Record<string, string> = { preparing: 'Preparando', audio: 'Mixando o áudio', rendering: 'Renderizando', finalizing: 'Finalizando', done: 'Concluído', error: 'Erro', cancelled: 'Cancelado' };

interface Probe { encoders: Array<{ id: string; codec: Codec; label: string; hardware: boolean; works: boolean; compiled: boolean; reason?: string; vendor: string }> }

export function exportView(ctx: AppCtx): View {
  const store = ctx.store!;
  const rec = store.project.manifest.recording;
  const el = h('div.page');
  let s: ExportSettings;
  let probe: Probe | null = null;
  let resKey = '1080p';
  let profile: string = 'custom';
  let range = { enabled: false, start: 0, end: 0 };
  // 'Só o cursor': kept in this view only, so a later normal export is not affected
  const mouseOnly = rec.screen.backend === 'cursor-only';
  let alpha = mouseOnly;
  let alphaFmt: 'prores' | 'vp9' = 'prores';
  const form = h('div.surface');
  const side = h('div.stack', { style: 'gap:16px' });

  const save = () => void window.smoove.settings.update({ export: s });
  const binding = objectBinding(() => s, (_p, _v, live) => { profile = 'custom'; if (live) renderSide(); else { save(); refresh(); } }, () => { save(); refresh(); });

  function applyRes(key: string): void {
    resKey = key;
    const long = RES.find(([k]) => k === key)?.[1] ?? 1080;
    if (long === -1) return;
    const base = long === 0 ? Math.max(rec.screen.width, rec.screen.height) : (long * 16) / 9;
    const o = outputSize(store.edit, rec.screen.width, rec.screen.height, Math.round(long === 0 ? base : Math.max(base, long)));
    // presets name the SHORT side (1080p = 1920×1080 landscape or 1080×1920 portrait)
    if (long > 0) {
      const k = long / Math.min(o.width, o.height);
      s.width = even(o.width * k); s.height = even(o.height * k);
    } else { s.width = even(o.width); s.height = even(o.height); }
  }

  function encoderOptions(): Array<[string, string]> {
    const list: Array<[string, string]> = [['auto', 'Automático (melhor disponível)']];
    for (const e of probe?.encoders.filter((x) => x.codec === s.codec) ?? []) {
      if (!e.compiled) continue;
      const untested = e.vendor === 'amd' ? ' · não testado em hardware AMD' : e.vendor === 'intel' ? ' · não testado em hardware Intel' : '';
      list.push([e.id, `${e.label}${e.works ? '' : ' (indisponível nesta máquina)'}${untested}`]);
    }
    return list;
  }

  function exportFpsHint(): string {
    const f = s.fps;
    const recFps = rec.screen.fps;
    const parts = [f < 24 ? 'Abaixo de 24 fps o movimento fica travado.' : f <= 30 ? 'Padrão para tutoriais e redes sociais. Arquivo menor.' : f <= 60 ? 'Movimento do mouse e rolagem bem mais fluidos. Arquivo maior.' : 'Muito fluido, arquivo bem maior e exportação mais lenta. O YouTube e a maioria das redes reproduzem no máximo 60 fps.'];
    if (f > recFps && rec.screen.backend !== 'cursor-only') parts.push(`A tela foi gravada a ${recFps} fps: acima disso, a imagem da tela repete quadros, mas o cursor, os cliques e o zoom são desenhados a cada quadro.`);
    return parts.join(' ');
  }

  function fpsControl(hint: string): Section['controls'][number] {
    return { kind: 'custom', label: 'Quadros por segundo', hint, render: () => fpsField(s.fps, [24, 30, 60, 120], (v) => { s.fps = v; profile = 'custom'; save(); refresh(); }) };
  }

  function alphaSection(): Section {
    return {
      title: 'Só o cursor (fundo transparente)',
      intro: mouseOnly
        ? 'Esta gravação tem só o mouse, então sai só o cursor e os efeitos de clique, com fundo transparente.'
        : 'Exporta só o cursor e os efeitos de clique, sem a tela, com fundo transparente. Serve para colocar por cima de outra gravação da mesma tela (OBS, por exemplo) e sincronizar no seu editor.',
      controls: [
        { kind: 'custom', label: 'Exportar só o cursor', when: () => !mouseOnly, render: () => {
          const i = h('input', { type: 'checkbox', checked: alpha, 'aria-label': 'Exportar só o cursor', onchange: () => { alpha = i.checked; refresh(); } });
          return h('label.switch', i, h('span'));
        } },
        { kind: 'custom', label: 'Formato', when: () => alpha, render: () => {
          const sel = h('select', { 'aria-label': 'Formato com transparência' }, h('option', { value: 'prores', selected: alphaFmt === 'prores' }, 'ProRes 4444 (.mov)'), h('option', { value: 'vp9', selected: alphaFmt === 'vp9' }, 'WebM VP9 (.webm)'));
          sel.addEventListener('change', () => { alphaFmt = sel.value as 'prores' | 'vp9'; refresh(); });
          return sel;
        } },
        { kind: 'custom', label: '', when: () => alpha, render: () => h('p.small.muted.hint', { style: 'margin:0' }, alphaFmt === 'prores'
          ? 'O formato de edição mais aceito com transparência (DaVinci Resolve, Premiere, After Effects, Final Cut, OBS). Arquivo grande.'
          : 'Arquivo bem menor. Abre no OBS, no navegador e em editores que leem WebM com transparência; alguns editores ignoram o canal alfa.') },
        { kind: 'custom', label: '', when: () => alpha, render: () => h('p.small.muted.hint', { style: 'margin:0' }, `Sai no tamanho da tela gravada (${rec.screen.width}×${rec.screen.height}), sem zoom, fundo nem webcam, para o cursor cair no mesmo lugar. Sem áudio. Esconda o cursor na outra gravação (no OBS: desmarque “Capturar cursor”).`) },
      ],
    };
  }

  function sections(): Section[] {
    const isGif = s.container === 'gif';
    if (alpha) {
      return [alphaSection(), { title: 'Imagem', controls: [
        fpsControl('Use o mesmo fps da outra gravação. O cursor é desenhado a cada quadro, então fica fluido em qualquer fps.'),
      ] }, ...baseSections(false).filter((x) => x.title === 'Trecho')];
    }
    return [alphaSection(), ...baseSections(isGif)];
  }

  function baseSections(isGif: boolean): Section[] {
    return [
      {
        title: 'Formato', controls: [
          { kind: 'custom', label: 'Qualidade', render: () => {
            const sel = h('select', { 'aria-label': 'Qualidade' }, ...[...QUALITY_PROFILES.map((q) => [q.id, q.label] as [string, string]), ['custom', 'Personalizado'] as [string, string]].map(([id, label]) => h('option', { value: id, selected: id === profile }, label)));
            sel.addEventListener('change', () => {
              const id = sel.value;
              const q = QUALITY_PROFILES.find((x) => x.id === id);
              profile = id;
              if (q) { s.codec = q.codec; s.video = { ...s.video, ...q.video }; if (!CODEC_CONTAINERS[s.codec].includes(s.container)) s.container = CODEC_CONTAINERS[s.codec][0]; s.encoder = 'auto'; }
              save(); refresh();
            });
            return sel;
          } },
          { kind: 'custom', label: 'Codec', render: () => {
            const sel = h('select', { 'aria-label': 'Codec' }, ...(Object.keys(CODEC_LABEL) as Codec[]).map((c) => h('option', { value: c, selected: c === s.codec }, CODEC_LABEL[c])));
            sel.addEventListener('change', () => {
              s.codec = sel.value as Codec; s.encoder = 'auto'; profile = 'custom';
              if (!CODEC_CONTAINERS[s.codec].includes(s.container)) s.container = CODEC_CONTAINERS[s.codec][0];
              if (!CONTAINER_AUDIO[s.container].includes(s.audio.codec)) s.audio.codec = CONTAINER_AUDIO[s.container][0];
              save(); refresh();
            });
            return sel;
          } },
          { kind: 'custom', label: 'Contêiner', render: () => {
            const sel = h('select', { 'aria-label': 'Contêiner' }, ...CODEC_CONTAINERS[s.codec].map((c) => h('option', { value: c, selected: c === s.container }, c.toUpperCase())));
            sel.addEventListener('change', () => { s.container = sel.value as ExportSettings['container']; if (!CONTAINER_AUDIO[s.container].includes(s.audio.codec)) s.audio.codec = CONTAINER_AUDIO[s.container][0]; save(); refresh(); });
            return sel;
          } },
          { kind: 'custom', label: 'Encoder', render: () => {
            const sel = h('select', { 'aria-label': 'Encoder' }, ...encoderOptions().map(([v, l]) => h('option', { value: v, selected: v === s.encoder }, l)));
            sel.addEventListener('change', () => { s.encoder = sel.value; save(); refresh(); });
            return sel;
          }, when: () => !isGif },
        ],
      },
      {
        title: 'Imagem', controls: [
          { kind: 'custom', label: 'Resolução', render: () => {
            const sel = h('select', { 'aria-label': 'Resolução' }, ...RES.map(([k]) => h('option', { value: k, selected: k === resKey }, k === 'original' ? `Original (${rec.screen.width}×${rec.screen.height})` : k === 'custom' ? 'Personalizada' : k)));
            sel.addEventListener('change', () => { applyRes(sel.value); save(); refresh(); });
            return sel;
          }, when: () => !isGif },
          { kind: 'slider', path: 'width', label: 'Largura', min: 128, max: 7680, step: 2, when: () => resKey === 'custom' && !isGif },
          { kind: 'slider', path: 'height', label: 'Altura', min: 128, max: 4320, step: 2, when: () => resKey === 'custom' && !isGif },
          { ...fpsControl(exportFpsHint()), when: () => !isGif },
          { kind: 'slider', path: 'gif.width', label: 'Largura do GIF', min: 160, max: 1600, step: 2, when: () => isGif },
          { kind: 'slider', path: 'gif.fps', label: 'Quadros por segundo', min: 5, max: 30, step: 1, when: () => isGif },
          { kind: 'select', path: 'gif.dither', label: 'Pontilhado', options: [['sierra2_4a', 'Sierra (padrão)'], ['floyd_steinberg', 'Floyd–Steinberg'], ['bayer', 'Bayer'], ['none', 'Nenhum']], describe: { sierra2_4a: 'GIF só tem 256 cores; o pontilhado mistura pontinhos para imitar as que faltam. Este é o melhor equilíbrio.', floyd_steinberg: 'Gradientes mais suaves, mas pode “chiar” em áreas lisas.', bayer: 'Padrão em grade, regular. Arquivo um pouco menor.', none: 'Sem mistura: cores em faixas, mas texto e interface ficam mais limpos e o arquivo, menor.' }, when: () => isGif },
          { kind: 'toggle', path: 'gif.loop', label: 'Repetir', hint: 'O GIF recomeça sozinho quando acaba.', when: () => isGif },
        ],
      },
      {
        title: 'Avançado', collapsed: true, when: () => !isGif, controls: [
          { kind: 'segmented', path: 'video.rateControl', label: 'Controle de taxa', options: [['quality', 'Qualidade constante'], ['vbr', 'VBR'], ['cbr', 'CBR']], describe: { quality: 'Mantém a mesma qualidade o vídeo todo; o tamanho do arquivo varia conforme o conteúdo. O melhor para salvar e publicar.', vbr: 'Bitrate variável: mira uma média de kbps. Use quando precisa prever o tamanho do arquivo.', cbr: 'Bitrate constante: mesma taxa o tempo todo. Só para transmissões e sistemas que exigem isso.' } },
          { kind: 'slider', path: 'video.quality', label: 'Qualidade', min: 0, max: 100, step: 1, when: (x) => x.video.rateControl === 'quality', hint: 'Maior = mais nítido e arquivo maior. 70 já fica ótimo para tela; acima de 85 a diferença é pequena.' },
          { kind: 'slider', path: 'video.bitrateKbps', label: 'Bitrate (kbps)', min: 500, max: 150000, step: 100, hint: 'Quantidade de dados por segundo de vídeo. Mais = melhor qualidade e arquivo maior.', when: (x) => x.video.rateControl !== 'quality' },
          { kind: 'custom', label: '', render: () => btn(`Sugerido: ${suggestedBitrate(s.width, s.height, s.fps, s.codec)} kbps`, { cls: 'sm ghost', onclick: () => { s.video.bitrateKbps = suggestedBitrate(s.width, s.height, s.fps, s.codec); save(); refresh(); } }), when: (x) => x.video.rateControl !== 'quality' },
          { kind: 'segmented', path: 'video.speed', label: 'Preset', options: [['quality', 'Qualidade'], ['balanced', 'Equilibrado'], ['fast', 'Rápido']], describe: { quality: 'O encoder gasta mais tempo procurando a melhor compressão: arquivo menor ou mais nítido, exportação mais lenta.', balanced: 'Meio-termo. Recomendado.', fast: 'Exporta mais rápido, com arquivo um pouco maior.' } },
          { kind: 'toggle', path: 'video.tenBit', label: '10 bits', hint: 'Mais tons de cor, menos faixas em degradês. Nem todo player e rede social aceita; deixe desligado se não tiver certeza. Só nos encoders que suportam (veja Ajustes → Encoders).' },
          { kind: 'slider', path: 'video.gop', label: 'Intervalo de keyframes', min: 0, max: 600, step: 1, hint: 'De quantos em quantos quadros entra um quadro completo. Menor = pular para qualquer ponto do vídeo fica mais rápido, mas o arquivo cresce. 0 = automático (a cada 2 segundos).' },
          { kind: 'select', path: 'audio.codec', label: 'Áudio', options: CONTAINER_AUDIO[s.container].map((a) => [a, { aac: 'AAC', opus: 'Opus', flac: 'FLAC', pcm_s16le: 'PCM 16 bits', none: 'Sem áudio' }[a]] as [string, string]) },
          { kind: 'select', path: 'audio.bitrateKbps', label: 'Bitrate do áudio', options: [['96', '96 kbps'], ['128', '128 kbps'], ['192', '192 kbps'], ['256', '256 kbps'], ['320', '320 kbps']], when: (x) => x.audio.codec === 'aac' || x.audio.codec === 'opus' },
          { kind: 'select', path: 'audio.sampleRate', label: 'Taxa de amostragem', options: [['44100', '44,1 kHz'], ['48000', '48 kHz']], describe: { '44100': 'Padrão de música e CD.', '48000': 'Padrão de vídeo. Recomendado.' } },
          { kind: 'segmented', path: 'audio.channels', label: 'Canais', options: [['1', 'Mono'], ['2', 'Estéreo']], describe: { '1': 'Um canal só. Bom para voz; arquivo menor.', '2': 'Esquerda e direita separados. Use se tiver música ou áudio do sistema.' } },
        ],
      },
      {
        title: 'Metadados', collapsed: true, controls: ['title', 'author', 'comment'].map((k) => ({
          kind: 'custom' as const, label: { title: 'Título', author: 'Autor', comment: 'Comentário' }[k], render: () => {
            const i = h('input', { type: 'text', value: (s.metadata as Record<string, string>)[k] ?? '' });
            i.addEventListener('change', () => { (s.metadata as Record<string, string>)[k] = i.value; save(); });
            return i;
          },
        })),
      },
      {
        title: 'Trecho', collapsed: true, controls: [
          { kind: 'custom', label: 'Exportar só um trecho', render: () => {
            const i = h('input', { type: 'checkbox', checked: range.enabled, onchange: () => { range.enabled = i.checked; if (!range.end) range.end = totalOut(store.edit.segments); refresh(); } });
            return h('label.switch', i, h('span'));
          } },
          ...(['start', 'end'] as const).map((k) => ({
            kind: 'custom' as const, label: k === 'start' ? 'Início (s)' : 'Fim (s)', when: () => range.enabled, render: () => {
              const i = h('input', { type: 'number', step: 0.1, min: 0, value: String(range[k].toFixed(2)) });
              i.addEventListener('change', () => { range[k] = Math.min(totalOut(store.edit.segments), Math.max(0, Number(i.value) || 0)); i.value = range[k].toFixed(2); renderSide(); });
              return i;
            },
          })),
        ],
      },
    ];
  }

  // segmented controls write strings; coerce the numeric ones
  const numericPaths = ['fps', 'audio.sampleRate', 'audio.channels', 'audio.bitrateKbps'];
  const rawSet = binding.set;
  binding.set = (p, v, live) => rawSet(p, numericPaths.includes(p) ? Number(v) : v, live);

  const collapsed = new Map<string, boolean>();
  function refresh(): void {
    // segmented/select compare strings
    const view = { ...s, fps: String(s.fps), audio: { ...s.audio, sampleRate: String(s.audio.sampleRate), channels: String(s.audio.channels), bitrateKbps: String(s.audio.bitrateKbps) } };
    const b = { ...binding, state: () => view };
    const real = { ...binding, state: () => s };
    form.replaceChildren(renderSections(sections(), { state: b.state, set: (p, v, live) => { real.set(p, v, live); }, commit: real.commit }, collapsed));
    renderSide();
  }

  function renderSide(): void {
    const dur = range.enabled ? Math.max(0, range.end - range.start) : totalOut(store.edit.segments);
    const fpsOut = s.container === 'gif' && !alpha ? s.gif.fps : s.fps;
    const est = !alpha && s.video.rateControl !== 'quality' && s.container !== 'gif' ? fmtBytes(((s.video.bitrateKbps + (s.audio.codec === 'none' ? 0 : s.audio.bitrateKbps)) * 1000 / 8) * dur) : null;
    const chosen = alpha ? probe?.encoders.find((e) => e.id === (alphaFmt === 'vp9' ? 'libvpx-vp9' : 'prores_ks')) : s.encoder === 'auto' ? probe?.encoders.find((e) => e.codec === s.codec && e.works && e.hardware) ?? probe?.encoders.find((e) => e.codec === s.codec && e.works) : probe?.encoders.find((e) => e.id === s.encoder);
    const summary = h('div.surface', { style: 'padding:16px' },
      h('h3', 'Resumo'),
      h('dl.stats', { style: 'grid-template-columns:repeat(2,1fr);margin:0' },
        h('div', h('dt', 'Duração'), h('dd', fmtTime(dur))),
        h('div', h('dt', 'Saída'), h('dd', alpha ? `${rec.screen.width}×${rec.screen.height} transparente` : s.container === 'gif' ? `${s.gif.width} px` : `${s.width}×${s.height}`)),
        h('div', h('dt', 'Quadros'), h('dd', String(Math.ceil(dur * fpsOut)))),
        h('div', h('dt', 'Tamanho estimado'), h('dd', est ?? '—'))),
      h('p.small.muted', { style: 'margin:12px 0 0' }, chosen ? `Encoder: ${chosen.label}${chosen.hardware ? ' (hardware)' : ' (CPU)'}${chosen.works ? '' : ` — indisponível: ${chosen.reason ?? ''}`}` : 'Verificando encoders…'),
      h('p.small.muted', { style: 'margin:4px 0 0' }, 'Composição: Canvas 2D (GPU do Chromium quando disponível). Decodificação: WebCodecs.'));
    const startBtn = btn(alpha ? 'Exportar cursor' : 'Exportar vídeo', { icon: 'export', cls: 'primary lg', disabled: running, onclick: () => void start() });
    side.replaceChildren(summary, startBtn, progressBox());
  }

  function progressBox(): HTMLElement {
    const p = lastProgress;
    if (!p) return h('div');
    const pct = p.totalFrames ? Math.round((p.frame / p.totalFrames) * 100) : 0;
    const box = h('div.surface', { style: 'padding:16px' },
      h('div.row', h('b', PHASE[p.phase] ?? p.phase), h('span.spacer'), p.phase === 'rendering' ? h('span.num', `${pct}%`) : null),
      h('div.progress', { class: p.phase === 'preparing' || p.phase === 'audio' || p.phase === 'finalizing' ? 'indeterminate' : '', style: 'margin:10px 0 14px' }, h('div', { style: `width:${p.phase === 'done' ? 100 : pct}%` })),
      h('dl.stats', { style: 'margin:0' },
        h('div', h('dt', 'Velocidade'), h('dd', `${p.renderFps.toFixed(1)} fps`)),
        h('div', h('dt', 'Tempo'), h('dd', fmtTime(p.elapsedSec))),
        h('div', h('dt', 'Restante'), h('dd', p.phase === 'rendering' ? fmtTime(p.etaSec) : '—')),
        h('div', h('dt', 'Quadros'), h('dd', `${p.frame}/${p.totalFrames}`)),
        h('div', h('dt', 'CPU (app)'), h('dd', p.cpuPercent !== undefined ? `${p.cpuPercent.toFixed(0)}%` : '—')),
        h('div', h('dt', 'Memória'), h('dd', p.memMB !== undefined ? `${p.memMB.toFixed(0)} MB` : '—')),
        h('div', h('dt', 'GPU / NVENC'), h('dd', p.gpu ? `${p.gpu.util}% / ${p.gpu.encoder}%` : '—')),
        h('div', h('dt', 'Arquivo'), h('dd', p.bytes ? fmtBytes(p.bytes) : '—'))),
      h('p.small.muted', { style: 'margin:10px 0 0' }, [p.encoder && `Encoder: ${p.encoder}`, p.decoderHw && `Decodificação: ${p.decoderHw}`, p.speed && `FFmpeg: ${p.speed}`].filter(Boolean).join(' · ')),
      p.fallbackReason ? h('div.notice', { style: 'margin-top:10px' }, icon('info'), p.fallbackReason) : null,
      p.phase === 'error' ? h('div.notice.error', { style: 'margin-top:10px' }, icon('warn'), p.message ?? 'Falha na exportação.') : null,
    );
    if (running) box.append(h('div.row', { style: 'margin-top:12px' }, btn('Cancelar exportação', { cls: 'danger', onclick: () => void window.smoove.export.cancel() })));
    if (p.phase === 'done' && p.outPath) box.append(h('div.row', { style: 'margin-top:12px' },
      btn('Abrir vídeo', { icon: 'play', cls: 'primary', onclick: () => void window.smoove.app.openPath(p.outPath!) }),
      btn('Mostrar na pasta', { icon: 'folder', onclick: () => void window.smoove.app.showItem(p.outPath!) })));
    return box;
  }

  async function start(): Promise<void> {
    if (range.enabled && range.end - range.start < 0.05) { toast('No trecho a exportar, o fim precisa vir depois do início.', 'error'); return; }
    await store.flush();
    const container = alpha ? (alphaFmt === 'vp9' ? 'webm' : 'mov') : s.container;
    const out = await window.smoove.export.chooseOutput(alpha ? `${store.project.manifest.name} (cursor)` : store.project.manifest.name, container);
    if (!out) return;
    try {
      lastProgress = null;
      running = true;
      const settings: ExportSettings = alpha
        ? { ...s, transparent: true, codec: alphaFmt, container: alphaFmt === 'vp9' ? 'webm' : 'mov', encoder: alphaFmt === 'vp9' ? 'libvpx-vp9' : 'prores_ks' }
        : { ...s, transparent: false, ...(s.container === 'gif' ? { codec: 'gif' as Codec } : {}) };
      const r = await window.smoove.export.start({ dir: store.dir, edit: store.edit, settings, outPath: out, range: range.enabled ? { start: range.start, end: range.end } : undefined });
      if (r.fallbackReason) toast(r.fallbackReason);
      renderSide();
    } catch (e) { running = false; toast(errorText(e), 'error'); renderSide(); }
  }

  const off = window.smoove.export.onProgress((p) => {
    renderSide();
    if (p.phase === 'done') toast('Exportação concluída.', 'ok');
    if (p.phase === 'error') toast(`Exportação falhou: ${p.message ?? ''}`, 'error');
  });

  el.append(h('h1', 'Exportar'), h('p.lede', 'O vídeo é renderizado quadro a quadro com o mesmo motor da prévia e codificado pelo FFmpeg. Encoders de hardware são testados de verdade antes de serem usados.'),
    h('div.split', form, side));

  void (async () => {
    const st = await window.smoove.settings.get();
    s = structuredClone(st.export) as ExportSettings;
    const match = RES.find(([, l]) => l > 0 && Math.min(s.width, s.height) === l);
    resKey = match ? match[0] : 'custom';
    // the saved size may come from a project with another shape: keep the resolution, follow this project's format
    if (resKey !== 'custom') applyRes(resKey);
    if (!s.metadata.title) s.metadata.title = store.project.manifest.name;
    refresh();
    try { probe = (await window.smoove.probe.get(false)) as Probe; refresh(); } catch (e) { toast(`Teste de encoders falhou: ${errorText(e)}`, 'error'); }
  })();

  return { el, dispose: () => off() };
}
