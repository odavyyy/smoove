/*
 * Global mouse tracking during a recording.
 *
 * Click capture via uiohook-napi follows Mouse Studio (c) 2026 moego0, MIT
 * (main.js onHookMouseDown). Rewritten for Smoove: positions come from the
 * hook events themselves (physical pixels, per-monitor DPI aware) instead of a
 * 16 ms setInterval poll + DIP×scaleFactor (wrong on mixed-DPI setups);
 * mouseup is recorded for press duration; double clicks are flagged; all
 * timestamps are epoch ms so they can be mapped onto any stream's timeline.
 * A low-rate poll stays as a safety net in case the hook is unavailable.
 */
import { screen } from 'electron';
import type { MouseButton } from '@shared/project';
import { logger } from '../logger';
import { nowEpoch } from './clock';

const log = logger('input');

export interface RawMove { e: number; x: number; y: number }
export interface RawClick { e: number; x: number; y: number; button: MouseButton; up: number; double: boolean }

type Hook = {
  on(ev: string, fn: (e: { x: number; y: number; button: unknown; clicks: number }) => void): void;
  removeListener(ev: string, fn: (...a: never[]) => void): void;
  start(): void;
  stop(): void;
};

let hook: Hook | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  hook = require('uiohook-napi').uIOhook as Hook;
} catch (e) {
  log.warn('uiohook-napi unavailable; falling back to polling (no clicks)', (e as Error).message);
}

export function hookAvailable(): boolean { return hook !== null; }

const buttonOf = (b: unknown): MouseButton => (b === 2 ? 'right' : b === 3 ? 'middle' : 'left');

export class InputTracker {
  moves: RawMove[] = [];
  clicks: RawClick[] = [];
  private paused = false;
  private running = false;
  private poll: NodeJS.Timeout | null = null;
  private lastMoveE = 0;
  private open = new Map<MouseButton, RawClick>();
  private hookEvents = 0;
  private startedAt = 0;

  private onMove = (e: { x: number; y: number }) => {
    if (this.paused) return;
    const t = nowEpoch();
    this.hookEvents++;
    // keep ≤ ~500 Hz; gaming mice can report 1000+ Hz
    if (t - this.lastMoveE < 2) return;
    this.lastMoveE = t;
    this.moves.push({ e: t, x: e.x, y: e.y });
  };

  private onDown = (e: { x: number; y: number; button: unknown; clicks: number }) => {
    if (this.paused) return;
    const t = nowEpoch();
    const c: RawClick = { e: t, x: e.x, y: e.y, button: buttonOf(e.button), up: 0, double: e.clicks >= 2 };
    this.clicks.push(c);
    this.open.set(c.button, c);
    this.moves.push({ e: t, x: e.x, y: e.y });
  };

  private onUp = (e: { x: number; y: number; button: unknown }) => {
    const c = this.open.get(buttonOf(e.button));
    if (c) { c.up = nowEpoch(); this.open.delete(c.button); }
  };

  start(): void {
    if (this.running) return;
    this.running = true;
    this.startedAt = nowEpoch();
    if (hook) {
      try {
        hook.on('mousemove', this.onMove);
        hook.on('mousedown', this.onDown);
        hook.on('mouseup', this.onUp);
        hook.start();
      } catch (e) {
        log.error('hook start failed', (e as Error).message);
      }
    }
    // Safety net: sample at 30 Hz when the hook produced nothing recently
    // (covers a missing hook and secure desktops where hooks are blocked).
    this.poll = setInterval(() => {
      if (this.paused) return;
      const t = nowEpoch();
      if (t - this.lastMoveE < 100) return;
      const p = screen.dipToScreenPoint(screen.getCursorScreenPoint());
      const last = this.moves[this.moves.length - 1];
      if (!last || last.x !== p.x || last.y !== p.y || t - last.e > 500) {
        this.moves.push({ e: t, x: Math.round(p.x), y: Math.round(p.y) });
        this.lastMoveE = t;
      }
    }, 33);
    // seed the initial position
    const p = screen.dipToScreenPoint(screen.getCursorScreenPoint());
    this.moves.push({ e: nowEpoch(), x: Math.round(p.x), y: Math.round(p.y) });
  }

  pause(): void { this.paused = true; }
  resume(): void { this.paused = false; }

  stop(): { moves: RawMove[]; clicks: RawClick[]; hookRate: number } {
    if (!this.running) return { moves: this.moves, clicks: this.clicks, hookRate: 0 };
    this.running = false;
    if (this.poll) clearInterval(this.poll);
    if (hook) {
      try {
        hook.stop();
        hook.removeListener('mousemove', this.onMove as never);
        hook.removeListener('mousedown', this.onDown as never);
        hook.removeListener('mouseup', this.onUp as never);
      } catch (e) { log.warn('hook stop failed', (e as Error).message); }
    }
    const secs = Math.max(0.001, (nowEpoch() - this.startedAt) / 1000);
    return { moves: this.moves, clicks: this.clicks, hookRate: this.hookEvents / secs };
  }
}
