/** Inspector panel schemas: each control maps to one EditState path. */
import type { Section } from './controls';
import { h } from './ui';

const POSITIONS: Array<[string, number, number]> = [['superior esquerdo', 0.14, 0.2], ['superior direito', 0.86, 0.2], ['centro', 0.5, 0.5], ['inferior esquerdo', 0.14, 0.8], ['inferior direito', 0.86, 0.8]];
import type { EditState } from '@shared/project';

type S = EditState;
const EASINGS: Array<[string, string]> = [
  ['easeInOutCubic', 'Suave (cúbica)'], ['easeInOut', 'Suave'], ['easeOut', 'Desacelerar'], ['easeIn', 'Acelerar'],
  ['easeInOutExpo', 'Exponencial'], ['easeOutBack', 'Com rebote'], ['smoothstep', 'Smoothstep'], ['linear', 'Linear'],
];
export { EASINGS };

const CLICK_EFFECTS: Array<[string, string]> = [['ripple', 'Onda'], ['waves', 'Ondas múltiplas'], ['orb', 'Esfera'], ['pressure', 'Pressão'], ['spotlight', 'Holofote'], ['none', 'Nenhum']];

export const CANVAS: Section[] = [
  {
    title: 'Formato', controls: [
      { kind: 'select', path: 'canvas.aspect', label: 'Proporção', options: [['auto', 'Original'], ['16:9', '16:9'], ['9:16', '9:16 (vertical)'], ['1:1', '1:1'], ['4:3', '4:3'], ['4:5', '4:5'], ['21:9', '21:9'], ['custom', 'Personalizada']] },
      { kind: 'slider', path: 'canvas.customAspect.w', label: 'Largura relativa', min: 1, max: 32, step: 1, when: (s: S) => s.canvas.aspect === 'custom' },
      { kind: 'slider', path: 'canvas.customAspect.h', label: 'Altura relativa', min: 1, max: 32, step: 1, when: (s: S) => s.canvas.aspect === 'custom' },
      { kind: 'slider', path: 'canvas.padding', label: 'Margem', min: 0, max: 20, step: 0.5, unit: '%' },
      { kind: 'slider', path: 'canvas.radius', label: 'Cantos', min: 0, max: 60, step: 1, unit: 'px' },
    ],
  },
  {
    title: 'Fundo', controls: [
      { kind: 'segmented', path: 'canvas.background.kind', label: 'Tipo', options: [['mesh', 'Malha'], ['gradient', 'Gradiente'], ['solid', 'Sólido'], ['image', 'Imagem']] },
      { kind: 'color', path: 'canvas.background.colors.0', label: 'Cor 1', when: (s: S) => s.canvas.background.kind !== 'image' },
      { kind: 'color', path: 'canvas.background.colors.1', label: 'Cor 2', when: (s: S) => s.canvas.background.kind === 'gradient' || s.canvas.background.kind === 'mesh' },
      { kind: 'color', path: 'canvas.background.colors.2', label: 'Cor 3', when: (s: S) => s.canvas.background.kind === 'mesh' },
      { kind: 'slider', path: 'canvas.background.angle', label: 'Ângulo', min: 0, max: 360, step: 1, unit: '°', when: (s: S) => s.canvas.background.kind === 'gradient' },
      { kind: 'slider', path: 'canvas.background.blur', label: 'Desfoque', min: 0, max: 60, step: 1, unit: 'px', when: (s: S) => s.canvas.background.kind === 'image' },
    ],
  },
  {
    title: 'Sombra', toggle: 'canvas.shadow.enabled', controls: [
      { kind: 'slider', path: 'canvas.shadow.blur', label: 'Desfoque', min: 0, max: 120, step: 1 },
      { kind: 'slider', path: 'canvas.shadow.opacity', label: 'Opacidade', min: 0, max: 100, step: 1, scale: 100, unit: '%' },
      { kind: 'slider', path: 'canvas.shadow.offsetY', label: 'Deslocamento', min: 0, max: 60, step: 1 },
    ],
  },
  {
    title: 'Contorno interno', toggle: 'canvas.inset.enabled', collapsed: true, controls: [
      { kind: 'color', path: 'canvas.inset.color', label: 'Cor' },
      { kind: 'slider', path: 'canvas.inset.width', label: 'Espessura', min: 0.5, max: 8, step: 0.5 },
    ],
  },
];

export const CURSOR: Section[] = [
  {
    title: 'Aparência', toggle: 'cursor.visible', controls: [
      { kind: 'select', path: 'cursor.shape', label: 'Forma', options: [['arrow', 'Seta'], ['arrowRound', 'Seta arredondada'], ['pointer', 'Mão'], ['dot', 'Ponto'], ['ring', 'Anel'], ['crosshair', 'Mira'], ['image', 'Imagem própria']] },
      { kind: 'slider', path: 'cursor.size', label: 'Tamanho', min: 10, max: 120, step: 1, unit: 'px' },
      { kind: 'color', path: 'cursor.fill', label: 'Preenchimento' },
      { kind: 'color', path: 'cursor.outline', label: 'Contorno' },
      { kind: 'slider', path: 'cursor.outlineWidth', label: 'Espessura do contorno', min: 0, max: 6, step: 0.25 },
    ],
  },
  {
    title: 'Movimento', controls: [
      { kind: 'slider', path: 'cursor.smoothing', label: 'Suavização', min: 0, max: 100, step: 1, scale: 100, unit: '%', hint: '0% mostra o movimento original.' },
      { kind: 'slider', path: 'cursor.speed', label: 'Resposta', min: 0.25, max: 3, step: 0.05, unit: '×' },
      { kind: 'segmented', path: 'cursor.interpolation', label: 'Interpolação', options: [['catmull', 'Curva'], ['linear', 'Linear']] },
      { kind: 'slider', path: 'cursor.tilt', label: 'Inclinação no movimento', min: 0, max: 30, step: 1, unit: '°' },
      { kind: 'slider', path: 'cursor.pressScale', label: 'Escala ao clicar', min: 0.6, max: 1.2, step: 0.01, unit: '×' },
      { kind: 'slider', path: 'cursor.hideWhenIdle', label: 'Esconder parado após', min: 0, max: 10, step: 0.5, unit: 's', hint: '0 = nunca esconder.' },
    ],
  },
  {
    title: 'Sombra', toggle: 'cursor.shadow.enabled', collapsed: true, controls: [
      { kind: 'color', path: 'cursor.shadow.color', label: 'Cor' },
      { kind: 'slider', path: 'cursor.shadow.blur', label: 'Desfoque', min: 0, max: 30, step: 1 },
      { kind: 'slider', path: 'cursor.shadow.offsetX', label: 'Deslocamento X', min: -20, max: 20, step: 1 },
      { kind: 'slider', path: 'cursor.shadow.offsetY', label: 'Deslocamento Y', min: -20, max: 20, step: 1 },
    ],
  },
  {
    title: 'Brilho', toggle: 'cursor.glow.enabled', collapsed: true, controls: [
      { kind: 'color', path: 'cursor.glow.color', label: 'Cor' },
      { kind: 'slider', path: 'cursor.glow.radius', label: 'Raio', min: 2, max: 60, step: 1 },
    ],
  },
];

function clickSection(title: string, key: 'clickLeft' | 'clickRight' | 'clickMiddle', collapsed = false): Section {
  return {
    title, collapsed, controls: [
      { kind: 'select', path: `cursor.${key}.effect`, label: 'Efeito', options: CLICK_EFFECTS },
      { kind: 'color', path: `cursor.${key}.color`, label: 'Cor', when: (s: S) => s.cursor[key].effect !== 'none' },
      { kind: 'slider', path: `cursor.${key}.size`, label: 'Tamanho', min: 10, max: 200, step: 1, when: (s: S) => s.cursor[key].effect !== 'none' },
      { kind: 'slider', path: `cursor.${key}.duration`, label: 'Duração', min: 0.1, max: 1.5, step: 0.05, unit: 's', when: (s: S) => s.cursor[key].effect !== 'none' },
    ],
  };
}

export const CLICKS: Section[] = [
  clickSection('Botão esquerdo', 'clickLeft'),
  clickSection('Botão direito', 'clickRight', true),
  clickSection('Botão do meio', 'clickMiddle', true),
  {
    title: 'Som de clique', toggle: 'cursor.sound.enabled', controls: [
      { kind: 'select', path: 'cursor.sound.preset', label: 'Som', options: [['soft', 'Suave'], ['mechanical', 'Mecânico'], ['tactile', 'Tátil'], ['pop', 'Pop']] },
      { kind: 'slider', path: 'cursor.sound.volume', label: 'Volume', min: 0, max: 100, step: 1, scale: 100, unit: '%' },
    ],
  },
];

function clickZoom(label: string, key: 'left' | 'right' | 'middle' | 'double'): Section['controls'] {
  return [
    { kind: 'toggle', path: `zoom.click.${key}.enabled`, label },
    { kind: 'slider', path: `zoom.click.${key}.zoom`, label: 'Zoom', min: 1, max: 4, step: 0.05, unit: '×', when: (s: S) => s.zoom.click[key].enabled },
    { kind: 'slider', path: `zoom.click.${key}.hold`, label: 'Manter por', min: 0.2, max: 5, step: 0.1, unit: 's', when: (s: S) => s.zoom.click[key].enabled },
  ];
}

export const ZOOM: Section[] = [
  {
    title: 'Zoom automático', toggle: 'zoom.enabled', controls: [
      { kind: 'slider', path: 'zoom.maxZoom', label: 'Zoom máximo', min: 1, max: 5, step: 0.05, unit: '×' },
      { kind: 'segmented', path: 'zoom.edges', label: 'Bordas', options: [['clamp', 'Travar'], ['elastic', 'Elástica'], ['free', 'Livre']] },
    ],
  },
  {
    title: 'Por movimento', toggle: 'zoom.motion.enabled', when: (s: S) => s.zoom.enabled, controls: [
      { kind: 'slider', path: 'zoom.motion.zoom', label: 'Intensidade', min: 1, max: 4, step: 0.05, unit: '×' },
      { kind: 'slider', path: 'zoom.motion.inSpeed', label: 'Velocidade de entrada', min: 0.3, max: 6, step: 0.1 },
      { kind: 'slider', path: 'zoom.motion.outSpeed', label: 'Velocidade de saída', min: 0.3, max: 6, step: 0.1 },
      { kind: 'slider', path: 'zoom.motion.smoothing', label: 'Suavidade do enquadramento', min: 0, max: 100, step: 1, scale: 100, unit: '%' },
      { kind: 'slider', path: 'zoom.motion.dwell', label: 'Tempo para ativar', min: 0, max: 3, step: 0.05, unit: 's' },
      { kind: 'slider', path: 'zoom.motion.holdAfter', label: 'Manter depois', min: 0, max: 5, step: 0.1, unit: 's' },
      { kind: 'slider', path: 'zoom.motion.minMove', label: 'Distância mínima', min: 0.01, max: 0.5, step: 0.01, hint: 'Fração da tela que o cursor precisa percorrer para reenquadrar.' },
      { kind: 'slider', path: 'zoom.motion.windowSec', label: 'Janela de análise', min: 0.5, max: 6, step: 0.1, unit: 's' },
      { kind: 'slider', path: 'zoom.motion.lookahead', label: 'Antecipação', min: 0, max: 1.5, step: 0.05, unit: 's' },
    ],
  },
  {
    title: 'Por clique', toggle: 'zoom.click.enabled', when: (s: S) => s.zoom.enabled, controls: [
      ...clickZoom('Botão esquerdo', 'left'), ...clickZoom('Duplo clique', 'double'), ...clickZoom('Botão direito', 'right'), ...clickZoom('Botão do meio', 'middle'),
    ],
  },
  {
    title: 'Por inatividade', toggle: 'zoom.idle.enabled', when: (s: S) => s.zoom.enabled, collapsed: true, controls: [
      { kind: 'slider', path: 'zoom.idle.after', label: 'Após', min: 0.5, max: 15, step: 0.5, unit: 's' },
      { kind: 'select', path: 'zoom.idle.action', label: 'Ação', options: [['reset', 'Voltar à tela inteira'], ['hold', 'Manter enquadramento'], ['zoomIn', 'Aproximar no cursor'], ['freeze', 'Congelar câmera']] },
      { kind: 'slider', path: 'zoom.idle.zoom', label: 'Zoom', min: 1, max: 4, step: 0.05, unit: '×', when: (s: S) => s.zoom.idle.action === 'zoomIn' },
    ],
  },
];

export const WEBCAM: Section[] = [
  {
    title: 'Webcam', toggle: 'webcam.enabled', controls: [
      { kind: 'segmented', path: 'webcam.shape', label: 'Forma', options: [['circle', 'Círculo'], ['squircle', 'Squircle'], ['rounded', 'Arredondada'], ['rect', 'Retângulo']] },
      { kind: 'slider', path: 'webcam.size', label: 'Tamanho', min: 5, max: 70, step: 0.5, scale: 100, unit: '%' },
      { kind: 'slider', path: 'webcam.aspect', label: 'Proporção', min: 0.5, max: 2.4, step: 0.01, when: (s: S) => s.webcam.shape !== 'circle' },
      { kind: 'slider', path: 'webcam.radius', label: 'Cantos', min: 0, max: 80, step: 1, when: (s: S) => s.webcam.shape === 'rounded' },
      { kind: 'custom', label: 'Posição', render: (b) => h('div.btn-group', { role: 'group', 'aria-label': 'Posição da webcam' }, ...POSITIONS.map(([l, x, y]) =>
        h('button.btn.sm', { type: 'button', title: l, onclick: () => { b.set('webcam.x', x, true); b.set('webcam.y', y); } }, l.split(' ').map((w) => w[0].toUpperCase()).join('')))) },
      { kind: 'slider', path: 'webcam.x', label: 'Horizontal', min: 0, max: 100, step: 0.5, scale: 100, unit: '%' },
      { kind: 'slider', path: 'webcam.y', label: 'Vertical', min: 0, max: 100, step: 0.5, scale: 100, unit: '%' },
      { kind: 'toggle', path: 'webcam.mirror', label: 'Espelhar' },
    ],
  },
  {
    title: 'Borda e sombra', collapsed: true, controls: [
      { kind: 'toggle', path: 'webcam.border.enabled', label: 'Borda' },
      { kind: 'color', path: 'webcam.border.color', label: 'Cor da borda', when: (s: S) => s.webcam.border.enabled },
      { kind: 'slider', path: 'webcam.border.width', label: 'Espessura', min: 1, max: 16, step: 0.5, when: (s: S) => s.webcam.border.enabled },
      { kind: 'toggle', path: 'webcam.shadow.enabled', label: 'Sombra' },
      { kind: 'slider', path: 'webcam.shadow.blur', label: 'Desfoque', min: 0, max: 80, step: 1, when: (s: S) => s.webcam.shadow.enabled },
      { kind: 'slider', path: 'webcam.shadow.opacity', label: 'Opacidade', min: 0, max: 100, step: 1, scale: 100, unit: '%', when: (s: S) => s.webcam.shadow.enabled },
    ],
  },
  {
    title: 'Fundo da câmera', collapsed: true, controls: [
      { kind: 'segmented', path: 'webcam.background.mode', label: 'Modo', options: [['none', 'Original'], ['blur', 'Desfocar'], ['color', 'Cor'], ['remove', 'Remover']] },
      { kind: 'slider', path: 'webcam.background.blur', label: 'Desfoque', min: 2, max: 40, step: 1, when: (s: S) => s.webcam.background.mode === 'blur' },
      { kind: 'color', path: 'webcam.background.color', label: 'Cor', when: (s: S) => s.webcam.background.mode === 'color' },
    ],
  },
  {
    title: 'Ajustes de imagem', collapsed: true, controls: [
      { kind: 'slider', path: 'webcam.filters.brightness', label: 'Brilho', min: 50, max: 150, step: 1, scale: 100, unit: '%' },
      { kind: 'slider', path: 'webcam.filters.contrast', label: 'Contraste', min: 50, max: 150, step: 1, scale: 100, unit: '%' },
      { kind: 'slider', path: 'webcam.filters.saturation', label: 'Saturação', min: 0, max: 200, step: 1, scale: 100, unit: '%' },
      { kind: 'slider', path: 'webcam.filters.grayscale', label: 'Preto e branco', min: 0, max: 100, step: 1, scale: 100, unit: '%' },
      { kind: 'slider', path: 'webcam.filters.blur', label: 'Desfoque', min: 0, max: 10, step: 0.5 },
    ],
  },
  {
    title: 'Rastreamento de rosto', toggle: 'webcam.faceTracking.enabled', controls: [
      { kind: 'slider', path: 'webcam.faceTracking.framing', label: 'Tamanho do rosto', min: 20, max: 90, step: 1, scale: 100, unit: '%' },
      { kind: 'slider', path: 'webcam.faceTracking.minZoom', label: 'Zoom mínimo', min: 1, max: 3, step: 0.05, unit: '×' },
      { kind: 'slider', path: 'webcam.faceTracking.maxZoom', label: 'Zoom máximo', min: 1, max: 4, step: 0.05, unit: '×' },
      { kind: 'slider', path: 'webcam.faceTracking.smoothing', label: 'Velocidade', min: 0.2, max: 4, step: 0.05, hint: 'Valores menores seguem o rosto com mais calma.' },
      { kind: 'slider', path: 'webcam.faceTracking.deadZone', label: 'Zona morta', min: 0, max: 0.3, step: 0.01 },
    ],
  },
  {
    title: 'Zoom ao falar', toggle: 'webcam.voiceZoom.enabled', controls: [
      { kind: 'slider', path: 'webcam.voiceZoom.zoom', label: 'Zoom extra', min: 1, max: 2, step: 0.01, unit: '×' },
      { kind: 'slider', path: 'webcam.voiceZoom.speed', label: 'Velocidade', min: 0.3, max: 6, step: 0.1 },
      { kind: 'slider', path: 'webcam.voiceZoom.maxZoom', label: 'Zoom máximo', min: 1, max: 4, step: 0.05, unit: '×' },
      { kind: 'slider', path: 'webcam.voiceZoom.growBubble', label: 'Crescer a bolha', min: 0, max: 40, step: 1, scale: 100, unit: '%' },
    ],
  },
  {
    title: 'Brilho na borda ao falar', toggle: 'webcam.voiceGlow.enabled', collapsed: true, controls: [
      { kind: 'color', path: 'webcam.voiceGlow.color', label: 'Cor' },
      { kind: 'slider', path: 'webcam.voiceGlow.strength', label: 'Intensidade', min: 0, max: 100, step: 1, scale: 100, unit: '%' },
    ],
  },
];

function track(title: string, key: 'mic' | 'system' | 'music'): Section {
  return {
    title, toggle: `audio.${key}.enabled`, controls: [
      { kind: 'slider', path: `audio.${key}.volume`, label: 'Volume', min: 0, max: 200, step: 1, scale: 100, unit: '%' },
      { kind: 'slider', path: `audio.${key}.fadeIn`, label: 'Fade de entrada', min: 0, max: 5, step: 0.1, unit: 's' },
      { kind: 'slider', path: `audio.${key}.fadeOut`, label: 'Fade de saída', min: 0, max: 5, step: 0.1, unit: 's' },
    ],
  };
}

export const AUDIO: Section[] = [
  track('Microfone', 'mic'),
  track('Áudio do sistema', 'system'),
  {
    ...track('Música', 'music'), controls: [
      ...track('Música', 'music').controls,
      { kind: 'slider', path: 'audio.music.offset', label: 'Pular o início da música', min: 0, max: 600, step: 0.5, unit: 's' },
      { kind: 'toggle', path: 'audio.music.loop', label: 'Repetir até o fim' },
      { kind: 'slider', path: 'audio.music.duckOnVoice', label: 'Abaixar quando houver voz', min: 0, max: 100, step: 1, scale: 100, unit: '%' },
    ],
  },
  {
    title: 'Detecção de voz', controls: [
      { kind: 'slider', path: 'vad.sensitivity', label: 'Sensibilidade', min: 0, max: 100, step: 1, scale: 100, unit: '%' },
      { kind: 'slider', path: 'vad.minSpeech', label: 'Fala mínima', min: 0.05, max: 1.5, step: 0.05, unit: 's' },
      { kind: 'slider', path: 'vad.minSilence', label: 'Silêncio mínimo', min: 0.1, max: 3, step: 0.05, unit: 's' },
    ],
  },
];
