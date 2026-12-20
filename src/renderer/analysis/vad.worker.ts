/// <reference lib="webworker" />
/** Runs the DSP voice detector off the UI thread. */
import { detectVoice, type VadOptions } from '@core/audio/vad';

self.onmessage = (e: MessageEvent<{ pcm: Float32Array; opts: VadOptions }>) => {
  try {
    const v = detectVoice(e.data.pcm, e.data.opts, 0);
    (self as unknown as Worker).postMessage({ ok: true, vad: v });
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, error: (err as Error).message });
  }
};
