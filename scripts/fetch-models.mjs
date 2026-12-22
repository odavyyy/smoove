// Downloads the on-device MediaPipe models (Apache-2.0) into resources/models.
// They are bundled with the app; nothing is fetched at runtime.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const MODELS = [
  { file: 'blaze_face_short_range.tflite', url: 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/latest/blaze_face_short_range.tflite' },
  { file: 'selfie_segmenter.tflite', url: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite' },
];
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'resources', 'models');
const ifMissing = process.argv.includes('--if-missing');
fs.mkdirSync(dir, { recursive: true });
for (const m of MODELS) {
  const out = path.join(dir, m.file);
  if (ifMissing && fs.existsSync(out) && fs.statSync(out).size > 1000) continue;
  try {
    const r = await fetch(m.url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
    console.log(`model ok: ${m.file} (${fs.statSync(out).size} bytes)`);
  } catch (e) {
    console.warn(`model download failed: ${m.file}: ${e.message} — face tracking / background removal will be disabled until "npm run models" succeeds.`);
  }
}
