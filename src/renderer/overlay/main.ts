/** Full-screen region picker: drag a rectangle, Enter/release to confirm, Esc to cancel. */
import '../app/styles.css';
import { h } from '../app/ui';

const box = h('div.region-box', { hidden: true });
const label = h('div.region-label', { hidden: true });
document.body.append(h('div.overlay-help', 'Arraste para selecionar a região · Esc para cancelar'), box, label);
let start: { x: number; y: number } | null = null;
let rect = { x: 0, y: 0, w: 0, h: 0 };

window.addEventListener('pointerdown', (e) => { start = { x: e.clientX, y: e.clientY }; box.hidden = false; label.hidden = false; update(e); });
window.addEventListener('pointermove', (e) => { if (start) update(e); });
window.addEventListener('pointerup', () => { if (start && rect.w > 8 && rect.h > 8) window.smoove.region.done(rect); start = null; });
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.smoove.region.done(null); });

function update(e: PointerEvent): void {
  const x = Math.min(start!.x, e.clientX); const y = Math.min(start!.y, e.clientY);
  // even sizes: H.264 needs even dimensions
  const w = Math.abs(e.clientX - start!.x) & ~1; const hgt = Math.abs(e.clientY - start!.y) & ~1;
  rect = { x: Math.round(x), y: Math.round(y), w, h: hgt };
  Object.assign(box.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${hgt}px` });
  label.textContent = `${w} × ${hgt}`;
  Object.assign(label.style, { left: `${x}px`, top: `${Math.max(4, y - 28)}px` });
}
