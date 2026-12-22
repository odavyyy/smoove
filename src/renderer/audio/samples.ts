/**
 * Recorded-style click samples, CC0 1.0 (SFX Kit by Wyzowl, from the npm
 * package @fastmotion/sfx 0.7.0; licence in assets/sounds/LICENSE.txt).
 * Inlined in the bundle so the editor and the export window (file://) load
 * them the same way, offline.
 */
import mouse from '../assets/sounds/click-mouse-medium.flac?inline';
import mouseSoft from '../assets/sounds/click-mouse-soft.flac?inline';
import button from '../assets/sounds/click-button-soft.flac?inline';

export const SAMPLES = { mouse, mouseSoft, button };
export type SampleId = keyof typeof SAMPLES;

const decoded = new Map<SampleId, Promise<AudioBuffer>>();
export function loadSample(id: SampleId): Promise<AudioBuffer> {
  let p = decoded.get(id);
  if (!p) {
    const bin = atob(SAMPLES[id].slice(SAMPLES[id].indexOf(',') + 1));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    p = new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes.buffer);
    decoded.set(id, p);
  }
  return p;
}
