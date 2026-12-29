/**
 * Inspector panel schemas: each control maps to one EditState path.
 * Every section has an intro and every control says, in plain words, what it
 * changes in the video; choice controls describe the option that is selected.
 */
import type { Section } from './controls';
import { h, btn } from './ui';
import { playClickNow } from '../audio/clicks';
import type { EditState } from '@shared/project';
import { CURSOR_STYLES, applyCursorStyle, matchCursorStyle } from '@core/cursor/styles';

const POSITIONS: Array<[string, number, number]> = [['superior esquerdo', 0.14, 0.2], ['superior direito', 0.86, 0.2], ['centro', 0.5, 0.5], ['inferior esquerdo', 0.14, 0.8], ['inferior direito', 0.86, 0.8]];

type S = EditState;
const EASINGS: Array<[string, string]> = [
  ['easeInOutCubic', 'Suave (cúbica)'], ['easeInOut', 'Suave'], ['easeOut', 'Desacelerar'], ['easeIn', 'Acelerar'],
  ['easeInOutExpo', 'Exponencial'], ['easeOutBack', 'Com rebote'], ['smoothstep', 'Smoothstep'], ['linear', 'Linear'],
];
export { EASINGS };
export const EASING_DESCRIBE: Record<string, string> = {
  easeInOutCubic: 'Começa devagar, acelera no meio e chega devagar. O mais natural para a maioria dos zooms.',
  easeInOut: 'Parecido com o cúbico, um pouco menos marcado.',
  easeOut: 'Sai rápido e vai freando até parar. Bom para chamar atenção logo.',
  easeIn: 'Sai devagar e vai acelerando até o fim.',
  easeInOutExpo: 'Quase parado no começo e no fim, muito rápido no meio. Mais dramático.',
  easeOutBack: 'Passa um pouco do ponto e volta, como uma mola.',
  smoothstep: 'Suave e equilibrado, sem exageros.',
  linear: 'Velocidade constante do início ao fim. Fica mecânico.',
};

const CLICK_EFFECTS: Array<[string, string]> = [['ripple', 'Onda'], ['waves', 'Ondas múltiplas'], ['orb', 'Esfera'], ['pressure', 'Pressão'], ['spotlight', 'Holofote'], ['none', 'Nenhum']];
const CLICK_DESCRIBE: Record<string, string> = {
  ripple: 'Um anel que se abre a partir do ponto do clique.',
  waves: 'Vários anéis em sequência, como uma pedra na água.',
  orb: 'Uma bolinha de luz que aparece e some no ponto do clique.',
  pressure: 'Um círculo que encolhe, como se o botão fosse apertado.',
  spotlight: 'Escurece o resto da tela por um instante e ilumina onde você clicou.',
  none: 'Não mostra nada ao clicar com este botão.',
};

export const CANVAS: Section[] = [
  {
    title: 'Formato', intro: 'O tamanho do vídeo final e o espaço em volta da gravação.', controls: [
      { kind: 'select', path: 'canvas.aspect', label: 'Proporção', options: [['auto', 'Original'], ['16:9', '16:9'], ['9:16', '9:16 (vertical)'], ['1:1', '1:1'], ['4:3', '4:3'], ['4:5', '4:5'], ['21:9', '21:9'], ['custom', 'Personalizada']], describe: {
        auto: 'Igual à tela gravada.',
        '16:9': 'Formato de vídeo comum: YouTube, apresentações, monitores.',
        '9:16': 'Vertical para Reels, TikTok e Shorts. Em Enquadramento você escolhe se a gravação aparece inteira ou enche a tela.',
        '1:1': 'Quadrado, bom para feed de redes sociais.',
        '4:3': 'Mais quadrado, como telas antigas e alguns tablets.',
        '4:5': 'Quase quadrado, ocupa mais espaço no feed do Instagram.',
        '21:9': 'Ultra-wide, cinematográfico.',
        custom: 'Defina a largura e a altura relativas abaixo.',
      } },
      { kind: 'segmented', path: 'canvas.fit', label: 'Enquadramento', options: [['contain', 'Tela inteira'], ['cover', 'Preencher']], when: (s: S) => s.canvas.aspect !== 'auto', describe: {
        contain: 'Mostra a gravação toda, com fundo no espaço que sobra.',
        cover: 'A gravação enche o vídeo e a câmera acompanha o cursor. O que está longe dele fica de fora.',
      } },
      { kind: 'slider', path: 'canvas.customAspect.w', label: 'Largura relativa', min: 1, max: 32, step: 1, when: (s: S) => s.canvas.aspect === 'custom' },
      { kind: 'slider', path: 'canvas.customAspect.h', label: 'Altura relativa', min: 1, max: 32, step: 1, when: (s: S) => s.canvas.aspect === 'custom' },
      { kind: 'slider', path: 'canvas.padding', label: 'Margem', min: 0, max: 20, step: 0.5, unit: '%', hint: 'Espaço de fundo em volta da gravação. 0% = a gravação ocupa o vídeo inteiro.' },
      { kind: 'slider', path: 'canvas.radius', label: 'Cantos', min: 0, max: 60, step: 1, unit: 'px', hint: 'Arredonda os cantos da gravação.' },
    ],
  },
  {
    title: 'Fundo', intro: 'O que aparece atrás da gravação (na margem e quando o vídeo tem outra proporção).', controls: [
      { kind: 'segmented', path: 'canvas.background.kind', label: 'Tipo', options: [['mesh', 'Malha'], ['gradient', 'Gradiente'], ['solid', 'Sólido'], ['image', 'Imagem']], describe: {
        mesh: 'Três cores misturadas suavemente, como manchas de luz.',
        gradient: 'Transição de uma cor para outra, na direção do ângulo.',
        solid: 'Uma cor só.',
        image: 'Uma imagem sua, com desfoque opcional.',
      } },
      { kind: 'color', path: 'canvas.background.colors.0', label: 'Cor 1', when: (s: S) => s.canvas.background.kind !== 'image' },
      { kind: 'color', path: 'canvas.background.colors.1', label: 'Cor 2', when: (s: S) => s.canvas.background.kind === 'gradient' || s.canvas.background.kind === 'mesh' },
      { kind: 'color', path: 'canvas.background.colors.2', label: 'Cor 3', when: (s: S) => s.canvas.background.kind === 'mesh' },
      { kind: 'slider', path: 'canvas.background.angle', label: 'Ângulo', min: 0, max: 360, step: 1, unit: '°', hint: 'Direção do gradiente. 0° vai de cima para baixo.', when: (s: S) => s.canvas.background.kind === 'gradient' },
      { kind: 'slider', path: 'canvas.background.blur', label: 'Desfoque', min: 0, max: 60, step: 1, unit: 'px', hint: 'Desfoca a imagem para ela não disputar atenção com a gravação.', when: (s: S) => s.canvas.background.kind === 'image' },
    ],
  },
  {
    title: 'Sombra', intro: 'Sombra embaixo da gravação, para ela parecer “flutuar” sobre o fundo.', toggle: 'canvas.shadow.enabled', controls: [
      { kind: 'slider', path: 'canvas.shadow.blur', label: 'Desfoque', min: 0, max: 120, step: 1, hint: 'Quanto maior, mais espalhada e suave.' },
      { kind: 'slider', path: 'canvas.shadow.opacity', label: 'Opacidade', min: 0, max: 100, step: 1, scale: 100, unit: '%', hint: 'Quão escura a sombra fica.' },
      { kind: 'slider', path: 'canvas.shadow.offsetY', label: 'Deslocamento', min: 0, max: 60, step: 1, hint: 'Empurra a sombra para baixo, como se a luz viesse de cima.' },
    ],
  },
  {
    title: 'Contorno interno', intro: 'Uma linha fina na borda da gravação, para separá-la do fundo.', toggle: 'canvas.inset.enabled', collapsed: true, controls: [
      { kind: 'color', path: 'canvas.inset.color', label: 'Cor' },
      { kind: 'slider', path: 'canvas.inset.width', label: 'Espessura', min: 0.5, max: 8, step: 0.5 },
    ],
  },
];

export const CURSOR: Section[] = [
  {
    title: 'Aparência', intro: 'O cursor é redesenhado a partir do movimento gravado, então mudar aqui não exige gravar de novo. Um estilo pronto aplica forma, cores e movimento de uma vez; qualquer ajuste depois vira “Personalizado”.', toggle: 'cursor.visible', controls: [
      { kind: 'custom', label: 'Estilo pronto', render: (b) => {
        const cur = matchCursorStyle((b.state() as S).cursor);
        const sel = h('select', { 'aria-label': 'Estilo pronto do cursor', onchange: () => {
          if (sel.value === 'custom') return;
          const next = applyCursorStyle((b.state() as S).cursor, sel.value);
          b.set('cursor', next); // one update: the inspector re-renders once, with every value applied
        } }, ...CURSOR_STYLES.map((x) => h('option', { value: x.id, selected: x.id === cur }, x.name)), h('option', { value: 'custom', selected: cur === 'custom', disabled: cur !== 'custom' }, 'Personalizado'));
        return sel;
      } },
      { kind: 'custom', render: (b) => {
        const cur = matchCursorStyle((b.state() as S).cursor);
        return h('p.section-intro', { style: 'margin:-6px 0 0' }, CURSOR_STYLES.find((x) => x.id === cur)?.description ?? 'Personalizado: seus próprios ajustes. Escolha um estilo acima para recomeçar dele.');
      } },
      { kind: 'select', path: 'cursor.shape', label: 'Forma', options: [['arrow', 'Seta'], ['arrowRound', 'Seta arredondada'], ['macos', 'Arredondada (Apple)'], ['pointer', 'Mão'], ['dot', 'Ponto'], ['ring', 'Anel'], ['crosshair', 'Mira'], ['image', 'Imagem própria']], describe: {
        arrow: 'A seta clássica do sistema.',
        arrowRound: 'Seta com cantos arredondados, mais moderna.',
        macos: 'Seta com todos os cantos arredondados, inspirada no macOS. Fica melhor escura com contorno branco.',
        pointer: 'A mãozinha de link.',
        dot: 'Um ponto, discreto. Bom para tutoriais em que o cursor não é o foco.',
        ring: 'Um anel vazado que não cobre o que está embaixo.',
        crosshair: 'Mira em cruz, para mostrar pontos exatos.',
        image: 'Uma imagem sua (PNG com fundo transparente).',
      } },
      { kind: 'slider', path: 'cursor.size', label: 'Tamanho', min: 10, max: 120, step: 1, unit: 'px', hint: 'Tamanho no vídeo final. O cursor do Windows tem cerca de 20 px.' },
      { kind: 'color', path: 'cursor.fill', label: 'Preenchimento' },
      { kind: 'color', path: 'cursor.outline', label: 'Contorno' },
      { kind: 'slider', path: 'cursor.outlineWidth', label: 'Espessura do contorno', min: 0, max: 6, step: 0.25, hint: 'Linha em volta do cursor. Ajuda a vê-lo em fundos da mesma cor.' },
    ],
  },
  {
    title: 'Movimento', intro: 'Como o cursor anda entre os pontos gravados.', controls: [
      { kind: 'slider', path: 'cursor.smoothing', label: 'Suavização', min: 0, max: 100, step: 1, scale: 100, unit: '%', hint: 'Tira os tremidos e deixa o caminho mais fluido. 0% mostra o movimento exatamente como foi gravado; valores altos fazem o cursor “deslizar”.' },
      { kind: 'slider', path: 'cursor.speed', label: 'Resposta', min: 0.25, max: 3, step: 0.05, unit: '×', hint: 'Quão rápido o cursor suavizado alcança a posição real. Menor = mais solto e atrasado; maior = mais colado ao movimento original.' },
      { kind: 'segmented', path: 'cursor.interpolation', label: 'Interpolação', options: [['catmull', 'Curva'], ['linear', 'Linear']], describe: {
        catmull: 'Liga os pontos gravados com curvas. Movimento mais orgânico.',
        linear: 'Liga os pontos em linha reta. Mais fiel, porém mais duro.',
      } },
      { kind: 'slider', path: 'cursor.tilt', label: 'Inclinação no movimento', min: 0, max: 30, step: 1, unit: '°', hint: 'O cursor inclina para o lado em que está indo, como se tivesse peso. 0° = sem inclinação.' },
      { kind: 'slider', path: 'cursor.motionBlur', label: 'Rastro de movimento (motion blur)', min: 0, max: 100, step: 1, scale: 100, unit: '%', hint: 'Em movimentos rápidos, o cursor deixa um rastro que some, como numa câmera. Parado, não aparece nada. 0% = desligado.' },
      { kind: 'slider', path: 'cursor.wobble', label: 'Balanço ao parar', min: 0, max: 100, step: 1, scale: 100, unit: '%', hint: 'O cursor balança como um pêndulo pendurado pela ponta: atrasa um pouco ao arrancar e balança ao parar, até se acomodar. A ponta continua exatamente no lugar do clique. 0% = desligado.' },
      { kind: 'slider', path: 'cursor.pressScale', label: 'Escala ao clicar', min: 0.6, max: 1.2, step: 0.01, unit: '×', hint: 'O cursor encolhe (abaixo de 1×) ou cresce (acima de 1×) enquanto o botão está apertado.' },
      { kind: 'slider', path: 'cursor.hideWhenIdle', label: 'Esconder parado após', min: 0, max: 10, step: 0.5, unit: 's', hint: 'Some com o cursor depois de ficar parado esse tempo; ele volta ao mexer. 0 = nunca esconder.' },
    ],
  },
  {
    title: 'Sombra', intro: 'Sombra embaixo do cursor, para destacá-lo do conteúdo.', toggle: 'cursor.shadow.enabled', collapsed: true, controls: [
      { kind: 'color', path: 'cursor.shadow.color', label: 'Cor' },
      { kind: 'slider', path: 'cursor.shadow.blur', label: 'Desfoque', min: 0, max: 30, step: 1, hint: 'Quanto maior, mais suave a sombra.' },
      { kind: 'slider', path: 'cursor.shadow.offsetX', label: 'Deslocamento X', min: -20, max: 20, step: 1, hint: 'Empurra a sombra para a esquerda (negativo) ou direita (positivo).' },
      { kind: 'slider', path: 'cursor.shadow.offsetY', label: 'Deslocamento Y', min: -20, max: 20, step: 1, hint: 'Empurra a sombra para cima (negativo) ou para baixo (positivo).' },
    ],
  },
  {
    title: 'Brilho', intro: 'Um halo de luz em volta do cursor, para ele chamar atenção.', toggle: 'cursor.glow.enabled', collapsed: true, controls: [
      { kind: 'color', path: 'cursor.glow.color', label: 'Cor' },
      { kind: 'slider', path: 'cursor.glow.radius', label: 'Raio', min: 2, max: 60, step: 1, hint: 'Até onde o brilho se espalha.' },
    ],
  },
];

function clickSection(title: string, key: 'clickLeft' | 'clickRight' | 'clickMiddle', collapsed = false): Section {
  return {
    title, collapsed, intro: `O efeito que aparece no vídeo quando você clica com o ${title.toLowerCase()}.`, controls: [
      { kind: 'select', path: `cursor.${key}.effect`, label: 'Efeito', options: CLICK_EFFECTS, describe: CLICK_DESCRIBE },
      { kind: 'color', path: `cursor.${key}.color`, label: 'Cor', when: (s: S) => s.cursor[key].effect !== 'none' },
      { kind: 'slider', path: `cursor.${key}.size`, label: 'Tamanho', min: 10, max: 200, step: 1, scale: 100, unit: '%', hint: 'Até onde o efeito cresce. 100% = padrão.', when: (s: S) => s.cursor[key].effect !== 'none' },
      { kind: 'slider', path: `cursor.${key}.duration`, label: 'Duração', min: 0.1, max: 1.5, step: 0.05, unit: 's', hint: 'Quanto tempo o efeito fica na tela.', when: (s: S) => s.cursor[key].effect !== 'none' },
    ],
  };
}

export const CLICKS: Section[] = [
  clickSection('Botão esquerdo', 'clickLeft'),
  clickSection('Botão direito', 'clickRight', true),
  clickSection('Botão do meio', 'clickMiddle', true),
  {
    title: 'Som de clique', intro: 'Um som curto em cada clique, colocado pelo app (não usa o som gravado). Escolha um para ouvir.', toggle: 'cursor.sound.enabled', controls: [
      { kind: 'select', path: 'cursor.sound.preset', label: 'Som', options: [['soft', 'Suave'], ['pop', 'Pop'], ['mouse', 'Mouse'], ['mouseSoft', 'Mouse silencioso'], ['trackpad', 'Trackpad']], onpick: (s: S) => playClickNow(s.cursor.sound.preset, s.cursor.sound.volume), describe: {
        soft: 'Um toque baixo e abafado.',
        pop: 'Um “pop” leve e agudo.',
        mouse: 'Clique natural de mouse: aperta e solta.',
        mouseSoft: 'O mesmo clique de mouse, mais baixo e macio.',
        trackpad: 'Curto e discreto, no estilo do clique de um trackpad de notebook.',
      } },
      { kind: 'custom', label: 'Testar', render: (b) => btn('Ouvir', { icon: 'play', cls: 'sm', onclick: () => { const c = (b.state() as S).cursor.sound; playClickNow(c.preset, c.volume); } }) },
      { kind: 'slider', path: 'cursor.sound.volume', label: 'Volume', min: 0, max: 100, step: 1, scale: 100, unit: '%' },
    ],
  },
];

function clickZoom(label: string, key: 'left' | 'right' | 'middle' | 'double'): Section['controls'] {
  return [
    { kind: 'toggle', path: `zoom.click.${key}.enabled`, label },
    { kind: 'slider', path: `zoom.click.${key}.zoom`, label: 'Zoom', min: 1, max: 4, step: 0.05, unit: '×', hint: 'Quanto aproxima no ponto do clique. 2× = mostra metade da tela.', when: (s: S) => s.zoom.click[key].enabled },
    { kind: 'slider', path: `zoom.click.${key}.hold`, label: 'Manter por', min: 0.2, max: 5, step: 0.1, unit: 's', hint: 'Quanto tempo fica aproximado depois do clique antes de voltar.', when: (s: S) => s.zoom.click[key].enabled },
  ];
}

/** Shown first in the Zoom tab; its own list because a mouse-only recording has no use for it. */
export const CAMERA3D: Section[] = [
  {
    title: 'Câmera 3D', intro: 'A gravação vira um plano no espaço, e a câmera olha para ela de lado enquanto segue o zoom. Os zooms abaixo decidem para onde ela vai.', toggle: 'camera3d.enabled', controls: [
      { kind: 'segmented', path: 'camera3d.mode', label: 'Ângulo', options: [['auto', 'Automático'], ['fixed', 'Fixo']], describe: {
        auto: 'A câmera muda de ângulo sozinha cada vez que o zoom vai para outro lugar.',
        fixed: 'Sempre o ângulo que você escolher abaixo.',
      } },
      { kind: 'slider', path: 'camera3d.intensity', label: 'Inclinação', min: 0, max: 100, step: 1, scale: 100, unit: '%', hint: 'Quanto a tela gira no espaço. Valores altos deixam o efeito mais dramático e o texto mais difícil de ler.', when: (s: S) => s.camera3d.mode === 'auto' },
      { kind: 'slider', path: 'camera3d.changeEvery', label: 'Trocar de ângulo a cada', min: 0, max: 20, step: 0.5, unit: 's', hint: 'Se o zoom ficar parado, a câmera muda de ângulo depois desse tempo. 0 = só muda com o zoom.', when: (s: S) => s.camera3d.mode === 'auto' },
      { kind: 'slider', path: 'camera3d.yaw', label: 'Girar para os lados', min: -50, max: 50, step: 1, unit: '°', hint: 'Positivo traz o lado direito para perto; negativo, o esquerdo.', when: (s: S) => s.camera3d.mode === 'fixed' },
      { kind: 'slider', path: 'camera3d.pitch', label: 'Inclinar para cima ou para baixo', min: -40, max: 40, step: 1, unit: '°', hint: 'Positivo traz o topo para perto; negativo, a parte de baixo.', when: (s: S) => s.camera3d.mode === 'fixed' },
      { kind: 'slider', path: 'camera3d.roll', label: 'Entortar', min: -20, max: 20, step: 0.5, unit: '°', hint: 'Gira o quadro, como uma câmera torta na mão.', when: (s: S) => s.camera3d.mode === 'fixed' },
      { kind: 'slider', path: 'camera3d.perspective', label: 'Perspectiva', min: 0, max: 100, step: 1, scale: 100, unit: '%', hint: 'Diferença de tamanho entre o lado perto e o lado longe.' },
      { kind: 'slider', path: 'camera3d.closer', label: 'Aproximação', min: 0.6, max: 2, step: 0.01, unit: '×', hint: 'Aproxima a câmera além do zoom. Abaixo de 1× mostra mais espaço em volta da tela.' },
      { kind: 'slider', path: 'camera3d.drift', label: 'Flutuação', min: 0, max: 100, step: 1, scale: 100, unit: '%', hint: 'Movimento lento da câmera quando ela está parada num lugar.' },
      { kind: 'slider', path: 'camera3d.motionBlur', label: 'Rastro de movimento', min: 0, max: 100, step: 1, scale: 100, unit: '%', hint: 'Borra a imagem quando a câmera anda rápido.' },
      { kind: 'slider', path: 'camera3d.depthBlur', label: 'Desfoque de profundidade', min: 0, max: 100, step: 1, scale: 100, unit: '%', hint: 'Desfoca as partes da tela que ficam mais perto ou mais longe do ponto principal.' },
      { kind: 'toggle', path: 'camera3d.blackBackground', label: 'Fundo preto', hint: 'Desligado: usa o fundo escolhido na aba Fundo.' },
    ],
  },
];

export const ZOOM: Section[] = [
  {
    title: 'Zoom automático', intro: 'A “câmera” aproxima sozinha onde você está trabalhando. Os três modos abaixo podem ser ligados juntos.', toggle: 'zoom.enabled', controls: [
      { kind: 'slider', path: 'zoom.maxZoom', label: 'Zoom máximo', min: 1, max: 5, step: 0.05, unit: '×', hint: 'Limite para todos os modos. 2× mostra metade da largura da tela; 3×, um terço.' },
      { kind: 'segmented', path: 'zoom.edges', label: 'Bordas', options: [['clamp', 'Travar'], ['elastic', 'Elástica'], ['free', 'Livre']], describe: {
        clamp: 'Travar: a câmera nunca passa da borda da tela. Perto dos cantos, o cursor deixa de ficar no centro, mas nunca aparece área vazia.',
        elastic: 'Elástica: perto da borda, a câmera passa um pouquinho dela e “resiste”, como um elástico. O cursor fica mais centralizado, e às vezes aparece uma faixa de fundo.',
        free: 'Livre: a câmera centraliza o cursor mesmo no canto da tela, mostrando o fundo além da borda.',
      } },
    ],
  },
  {
    title: 'Por movimento', intro: 'Quando o cursor fica trabalhando numa área pequena (digitando num campo, mexendo num menu), a câmera aproxima e acompanha. Quando ele sai para longe, ela volta.', toggle: 'zoom.motion.enabled', when: (s: S) => s.zoom.enabled, controls: [
      { kind: 'slider', path: 'zoom.motion.zoom', label: 'Intensidade', min: 1, max: 4, step: 0.05, unit: '×', hint: 'Quanto aproxima.' },
      { kind: 'slider', path: 'zoom.motion.dwell', label: 'Tempo para ativar', min: 0, max: 3, step: 0.05, unit: 's', hint: 'Quanto tempo o cursor precisa ficar mexendo numa mesma área antes de a câmera aproximar. Menor = aproxima logo; maior = só em trabalhos demorados.' },
      { kind: 'slider', path: 'zoom.motion.holdAfter', label: 'Manter depois', min: 0, max: 5, step: 0.1, unit: 's', hint: 'Quando o cursor sai da área, espera esse tempo antes de afastar. Evita ficar entrando e saindo.' },
      { kind: 'slider', path: 'zoom.motion.inSpeed', label: 'Velocidade de entrada', min: 0.3, max: 6, step: 0.1, hint: 'Quão rápido a câmera aproxima.' },
      { kind: 'slider', path: 'zoom.motion.outSpeed', label: 'Velocidade de saída', min: 0.3, max: 6, step: 0.1, hint: 'Quão rápido a câmera volta para a tela inteira.' },
      { kind: 'slider', path: 'zoom.motion.smoothing', label: 'Suavidade do enquadramento', min: 0, max: 100, step: 1, scale: 100, unit: '%', hint: 'Com o zoom ativo, a câmera acompanha o cursor com mais calma (alto) ou mais rápido (baixo).' },
      { kind: 'slider', path: 'zoom.motion.minMove', label: 'Distância mínima', min: 0.01, max: 0.5, step: 0.01, hint: 'Com o zoom ativo, a câmera só se move quando o cursor chega perto da borda do quadro (valor maior = câmera mais parada).' },
      { kind: 'slider', path: 'zoom.motion.windowSec', label: 'Janela de análise', min: 0.5, max: 6, step: 0.1, unit: 's', hint: 'Quantos segundos de movimento contam para decidir se o cursor está “numa área só”. Maior = decisões mais estáveis, menos zooms.' },
      { kind: 'slider', path: 'zoom.motion.lookahead', label: 'Antecipação', min: 0, max: 1.5, step: 0.05, unit: 's', hint: 'A câmera começa a se mover um pouco antes do cursor, já que o movimento inteiro é conhecido. 0 = reage só depois.' },
    ],
  },
  {
    title: 'Por clique', intro: 'A câmera aproxima no ponto de cada clique e volta depois de um tempo. Configure cada botão separado.', toggle: 'zoom.click.enabled', when: (s: S) => s.zoom.enabled, controls: [
      ...clickZoom('Botão esquerdo', 'left'), ...clickZoom('Duplo clique', 'double'), ...clickZoom('Botão direito', 'right'), ...clickZoom('Botão do meio', 'middle'),
    ],
  },
  {
    title: 'Por inatividade', intro: 'O que a câmera faz quando o mouse fica parado por um tempo.', toggle: 'zoom.idle.enabled', when: (s: S) => s.zoom.enabled, collapsed: true, controls: [
      { kind: 'slider', path: 'zoom.idle.after', label: 'Após', min: 0.5, max: 15, step: 0.5, unit: 's', hint: 'Tempo com o mouse parado até a ação acontecer.' },
      { kind: 'select', path: 'zoom.idle.action', label: 'Ação', options: [['reset', 'Voltar à tela inteira'], ['hold', 'Manter enquadramento'], ['zoomIn', 'Aproximar no cursor'], ['freeze', 'Congelar câmera']], describe: {
        reset: 'Afasta e mostra a tela toda. Bom para quando você para e explica algo.',
        hold: 'Fica onde está, sem afastar.',
        zoomIn: 'Aproxima onde o cursor parou, para destacar aquele ponto.',
        freeze: 'Congela a câmera exatamente como está, até o mouse voltar a mexer.',
      } },
      { kind: 'slider', path: 'zoom.idle.zoom', label: 'Zoom', min: 1, max: 4, step: 0.05, unit: '×', when: (s: S) => s.zoom.idle.action === 'zoomIn' },
    ],
  },
];

export const WEBCAM: Section[] = [
  {
    title: 'Webcam', intro: 'A bolha da câmera por cima da gravação.', toggle: 'webcam.enabled', controls: [
      { kind: 'segmented', path: 'webcam.shape', label: 'Forma', options: [['circle', 'Círculo'], ['squircle', 'Squircle'], ['rounded', 'Arredondada'], ['rect', 'Retângulo']], describe: {
        circle: 'Bolha redonda.',
        squircle: 'Entre quadrado e círculo, como os ícones do iPhone.',
        rounded: 'Retângulo com cantos arredondados ajustáveis.',
        rect: 'Retângulo de cantos retos.',
      } },
      { kind: 'slider', path: 'webcam.size', label: 'Tamanho', min: 5, max: 70, step: 0.5, scale: 100, unit: '%', hint: 'Em relação à altura do vídeo.' },
      { kind: 'slider', path: 'webcam.aspect', label: 'Proporção', min: 0.5, max: 2.4, step: 0.01, hint: 'Largura dividida pela altura. 1 = quadrado; maior = mais largo.', when: (s: S) => s.webcam.shape !== 'circle' },
      { kind: 'slider', path: 'webcam.radius', label: 'Cantos', min: 0, max: 80, step: 1, when: (s: S) => s.webcam.shape === 'rounded' },
      { kind: 'custom', label: 'Posição', hint: 'Atalhos para os cantos e o centro. Ajuste fino logo abaixo.', render: (b) => h('div.btn-group', { role: 'group', 'aria-label': 'Posição da webcam' }, ...POSITIONS.map(([l, x, y]) =>
        h('button.btn.sm', { type: 'button', title: l, onclick: () => { b.set('webcam.x', x, true); b.set('webcam.y', y); } }, l.split(' ').map((w) => w[0].toUpperCase()).join('')))) },
      { kind: 'slider', path: 'webcam.x', label: 'Horizontal', min: 0, max: 100, step: 0.5, scale: 100, unit: '%', hint: '0% = esquerda, 100% = direita.' },
      { kind: 'slider', path: 'webcam.y', label: 'Vertical', min: 0, max: 100, step: 0.5, scale: 100, unit: '%', hint: '0% = topo, 100% = base.' },
      { kind: 'toggle', path: 'webcam.mirror', label: 'Espelhar', hint: 'Inverte a imagem como num espelho. É como você se vê na câmera do celular.' },
    ],
  },
  {
    title: 'Borda e sombra', collapsed: true, controls: [
      { kind: 'toggle', path: 'webcam.border.enabled', label: 'Borda', hint: 'Uma linha em volta da bolha.' },
      { kind: 'color', path: 'webcam.border.color', label: 'Cor da borda', when: (s: S) => s.webcam.border.enabled },
      { kind: 'slider', path: 'webcam.border.width', label: 'Espessura', min: 1, max: 16, step: 0.5, when: (s: S) => s.webcam.border.enabled },
      { kind: 'toggle', path: 'webcam.shadow.enabled', label: 'Sombra', hint: 'Sombra embaixo da bolha, para destacá-la do conteúdo.' },
      { kind: 'slider', path: 'webcam.shadow.blur', label: 'Desfoque', min: 0, max: 80, step: 1, when: (s: S) => s.webcam.shadow.enabled },
      { kind: 'slider', path: 'webcam.shadow.opacity', label: 'Opacidade', min: 0, max: 100, step: 1, scale: 100, unit: '%', when: (s: S) => s.webcam.shadow.enabled },
    ],
  },
  {
    title: 'Fundo da câmera', intro: 'Troca o que aparece atrás de você. A pessoa é separada do fundo no seu computador, com IA local.', collapsed: true, controls: [
      { kind: 'segmented', path: 'webcam.background.mode', label: 'Modo', options: [['none', 'Original'], ['blur', 'Desfocar'], ['color', 'Cor'], ['remove', 'Remover']], describe: {
        none: 'Mostra o fundo como foi gravado.',
        blur: 'Desfoca o fundo e deixa você nítido, como o modo retrato.',
        color: 'Troca o fundo por uma cor.',
        remove: 'Remove o fundo: só você aparece, por cima da gravação, sem a borda e a sombra da bolha.',
      } },
      { kind: 'slider', path: 'webcam.background.blur', label: 'Desfoque', min: 2, max: 40, step: 1, when: (s: S) => s.webcam.background.mode === 'blur' },
      { kind: 'color', path: 'webcam.background.color', label: 'Cor', when: (s: S) => s.webcam.background.mode === 'color' },
    ],
  },
  {
    title: 'Ajustes de imagem', intro: 'Correções simples na imagem da câmera.', collapsed: true, controls: [
      { kind: 'slider', path: 'webcam.filters.brightness', label: 'Brilho', min: 50, max: 150, step: 1, scale: 100, unit: '%', hint: '100% = original.' },
      { kind: 'slider', path: 'webcam.filters.contrast', label: 'Contraste', min: 50, max: 150, step: 1, scale: 100, unit: '%', hint: '100% = original.' },
      { kind: 'slider', path: 'webcam.filters.saturation', label: 'Saturação', min: 0, max: 200, step: 1, scale: 100, unit: '%', hint: 'Intensidade das cores. 100% = original; 0% = sem cor.' },
      { kind: 'slider', path: 'webcam.filters.grayscale', label: 'Preto e branco', min: 0, max: 100, step: 1, scale: 100, unit: '%' },
      { kind: 'slider', path: 'webcam.filters.blur', label: 'Desfoque', min: 0, max: 10, step: 0.5, hint: 'Desfoca a imagem inteira da câmera.' },
    ],
  },
  {
    title: 'Rastreamento de rosto', intro: 'A bolha acompanha seu rosto e o mantém enquadrado, mesmo quando você se mexe. Precisa da análise de rosto (feita depois de gravar).', toggle: 'webcam.faceTracking.enabled', controls: [
      { kind: 'slider', path: 'webcam.faceTracking.framing', label: 'Tamanho do rosto', min: 20, max: 90, step: 1, scale: 100, unit: '%', hint: 'Quanto da altura da bolha o rosto ocupa. Maior = mais perto.' },
      { kind: 'slider', path: 'webcam.faceTracking.minZoom', label: 'Zoom mínimo', min: 1, max: 3, step: 0.05, unit: '×', hint: 'O mínimo que a câmera aproxima, mesmo com você perto dela.' },
      { kind: 'slider', path: 'webcam.faceTracking.maxZoom', label: 'Zoom máximo', min: 1, max: 4, step: 0.05, unit: '×', hint: 'O máximo que aproxima quando você está longe. Zoom alto perde nitidez.' },
      { kind: 'slider', path: 'webcam.faceTracking.smoothing', label: 'Velocidade', min: 0.2, max: 4, step: 0.05, hint: 'Quão rápido a bolha segue o rosto. Menor = segue com mais calma.' },
      { kind: 'slider', path: 'webcam.faceTracking.deadZone', label: 'Zona morta', min: 0, max: 0.3, step: 0.01, hint: 'Movimentos pequenos da cabeça dentro desta margem são ignorados, para a imagem não ficar balançando. 0 = segue tudo.' },
    ],
  },
  {
    title: 'Zoom ao falar', intro: 'Quando você fala, a câmera aproxima um pouco no seu rosto e volta no silêncio. Usa a detecção de voz da aba Áudio.', toggle: 'webcam.voiceZoom.enabled', controls: [
      { kind: 'slider', path: 'webcam.voiceZoom.zoom', label: 'Zoom extra', min: 1, max: 2, step: 0.01, unit: '×', hint: 'Quanto aproxima a mais enquanto você fala.' },
      { kind: 'slider', path: 'webcam.voiceZoom.speed', label: 'Velocidade', min: 0.3, max: 6, step: 0.1, hint: 'Quão rápido entra e sai o zoom.' },
      { kind: 'slider', path: 'webcam.voiceZoom.maxZoom', label: 'Zoom máximo', min: 1, max: 4, step: 0.05, unit: '×', hint: 'Limite somando o rastreamento de rosto e o zoom ao falar.' },
      { kind: 'slider', path: 'webcam.voiceZoom.growBubble', label: 'Crescer a bolha', min: 0, max: 40, step: 1, scale: 100, unit: '%', hint: 'Além do zoom, a bolha fica maior enquanto você fala. 0% = tamanho fixo.' },
    ],
  },
  {
    title: 'Brilho na borda ao falar', intro: 'A borda da bolha acende quando você fala.', toggle: 'webcam.voiceGlow.enabled', collapsed: true, controls: [
      { kind: 'color', path: 'webcam.voiceGlow.color', label: 'Cor' },
      { kind: 'slider', path: 'webcam.voiceGlow.strength', label: 'Intensidade', min: 0, max: 100, step: 1, scale: 100, unit: '%' },
    ],
  },
];

function track(title: string, key: 'mic' | 'system' | 'music', intro: string): Section {
  return {
    title, intro, toggle: `audio.${key}.enabled`, controls: [
      { kind: 'slider', path: `audio.${key}.volume`, label: 'Volume', min: 0, max: 200, step: 1, scale: 100, unit: '%', hint: '100% = como foi gravado. Acima disso aumenta, e pode distorcer.' },
      { kind: 'slider', path: `audio.${key}.fadeIn`, label: 'Fade de entrada', min: 0, max: 5, step: 0.1, unit: 's', hint: 'O som começa em silêncio e sobe até o volume normal nesse tempo.' },
      { kind: 'slider', path: `audio.${key}.fadeOut`, label: 'Fade de saída', min: 0, max: 5, step: 0.1, unit: 's', hint: 'O som vai baixando até sumir no fim do vídeo.' },
    ],
  };
}

const music = track('Música', 'music', 'Uma música de fundo escolhida por você.');
export const AUDIO: Section[] = [
  track('Microfone', 'mic', 'Sua voz.'),
  track('Áudio do sistema', 'system', 'O som que saiu do computador durante a gravação.'),
  {
    ...music, controls: [
      ...music.controls,
      { kind: 'slider', path: 'audio.music.offset', label: 'Pular o início da música', min: 0, max: 600, step: 0.5, unit: 's', hint: 'Começa a música a partir deste ponto, para pular uma introdução longa.' },
      { kind: 'toggle', path: 'audio.music.loop', label: 'Repetir até o fim', hint: 'Se a música acabar antes do vídeo, ela recomeça.' },
      { kind: 'slider', path: 'audio.music.duckOnVoice', label: 'Abaixar quando houver voz', min: 0, max: 100, step: 1, scale: 100, unit: '%', hint: 'Quanto a música baixa enquanto você fala, para não cobrir sua voz. 0% = não baixa.' },
    ],
  },
  {
    title: 'Detecção de voz', intro: 'Descobre, no seu computador, quando você está falando. É usada pelo zoom ao falar, pelo brilho da webcam e para abaixar a música.', controls: [
      { kind: 'slider', path: 'vad.sensitivity', label: 'Sensibilidade', min: 0, max: 100, step: 1, scale: 100, unit: '%', hint: 'Mais alta pega falas baixas, mas pode confundir ruído com voz. Mais baixa ignora ruído, mas pode perder palavras baixas.' },
      { kind: 'slider', path: 'vad.minSpeech', label: 'Fala mínima', min: 0.05, max: 1.5, step: 0.05, unit: 's', hint: 'Sons mais curtos que isso não contam como fala (tosses, cliques de teclado).' },
      { kind: 'slider', path: 'vad.minSilence', label: 'Silêncio mínimo', min: 0.1, max: 3, step: 0.05, unit: 's', hint: 'Pausas mais curtas que isso continuam contando como fala, para não cortar entre palavras.' },
    ],
  },
];
