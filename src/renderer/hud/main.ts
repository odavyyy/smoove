/** Floating recording bar (always on top, excluded from capture). */
import '../app/styles.css';
import { h, icon, fmtTime } from '../app/ui';

let state = 'recording';
let elapsed = 0;
let last = performance.now();
const time = h('span.rec-time.tc', '00:00');
const dot = h('span.rec-dot.live');
const pauseBtn = h('button.btn.sm.icon-only.ghost', { type: 'button', title: 'Pausar', onclick: () => window.smoove.hud.action('togglePause') }, icon('pause'));
const bar = h('div.hud-bar', dot, time,
  pauseBtn,
  h('button.btn.sm.record', { type: 'button', title: 'Parar e editar', onclick: () => window.smoove.hud.action('toggleRecord') }, icon('stop'), 'Parar'),
  h('button.btn.sm.icon-only.ghost', { type: 'button', title: 'Cancelar gravação', onclick: () => window.smoove.hud.action('cancel') }, icon('close')));
document.body.append(bar);

function apply(s: { state: string; elapsedMs: number } | null): void {
  if (!s) return;
  state = s.state;
  elapsed = s.elapsedMs;
  last = performance.now();
  dot.classList.toggle('live', state === 'recording');
  pauseBtn.replaceChildren(icon(state === 'paused' ? 'play' : 'pause'));
  pauseBtn.title = state === 'paused' ? 'Continuar' : 'Pausar';
}
window.smoove.hud.onState((s) => apply(s as { state: string; elapsedMs: number }));
void window.smoove.hud.status().then(apply);
const tick = () => {
  const now = performance.now();
  if (state === 'recording') elapsed += now - last;
  last = now;
  time.textContent = fmtTime(elapsed / 1000);
  requestAnimationFrame(tick);
};
tick();
