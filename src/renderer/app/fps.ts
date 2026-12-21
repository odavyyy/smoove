/** Frame-rate field: quick picks plus a number the user can type (1–240). */
import { h } from './ui';
import { MAX_FPS, MIN_FPS, clampFps } from '@shared/fps';

export function fpsField(value: number, quick: number[], onChange: (fps: number) => void): HTMLElement {
  const input = h('input', { type: 'number', min: MIN_FPS, max: MAX_FPS, step: 1, value: String(value), 'aria-label': 'Quadros por segundo (número)', style: 'width:76px' });
  const commit = () => { const v = clampFps(input.value, value); input.value = String(v); if (v !== value) onChange(v); };
  input.addEventListener('change', commit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(); });
  const uniq = [...new Set(quick.filter((q) => q >= MIN_FPS && q <= MAX_FPS))].sort((a, b) => a - b);
  return h('div.row', { style: 'gap:8px;flex-wrap:wrap' },
    h('div.btn-group', ...uniq.map((q) => h('button.btn.sm', { type: 'button', 'aria-pressed': String(q === value), onclick: () => onChange(q) }, String(q)))),
    input);
}

/** What the user should know about a recording frame rate, measured on the test PC. */
export function captureFpsHint(fps: number, displayHz: number, mouseOnly: boolean): string {
  if (mouseOnly) return 'O mouse é lido bem mais rápido que isso; o fps aqui só define a fluidez do cursor exportado.';
  const parts: string[] = [];
  if (displayHz > 0 && fps > displayHz) parts.push(`Sua tela atualiza a ${displayHz} Hz: acima disso, os quadros só se repetem.`);
  if (fps > 60) parts.push('Acima de 60 fps, a captura deste app não pega todos os quadros novos da tela: no PC de teste (tela de 260 Hz), pedindo 120 vieram de 70 a 110 quadros diferentes por segundo, e pedindo 240, de 115 a 165. O arquivo sai com os quadros pedidos; os que faltam se repetem. O cursor e o zoom são desenhados a cada quadro, então ficam fluidos em qualquer fps.');
  if (!parts.length) parts.push(fps >= 50 ? 'Movimento fluido. Recomendado para tutoriais.' : fps >= 25 ? 'Padrão de vídeo. Arquivo menor.' : 'Abaixo de 24 fps o movimento fica travado.');
  return parts.join(' ');
}
