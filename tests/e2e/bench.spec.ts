/**
 * Export benchmark on this machine: renders a synthetic project through the
 * real pipeline and records throughput and per-stage cost. Output:
 * docs/BENCHMARKS.md (numbers are machine-specific; the file says which machine).
 */
import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeFixture } from './fixture';

const CASES = [
  { name: '1080p30 → 1080p30, H.264 auto', w: 1920, h: 1080, fps: 30, enc: 'auto', codec: 'h264', webcam: false },
  { name: '1080p30 → 1080p30, H.264 libx264', w: 1920, h: 1080, fps: 30, enc: 'libx264', codec: 'h264', webcam: false },
  { name: '1080p30 → 1080p60, H.264 auto', w: 1920, h: 1080, fps: 60, enc: 'auto', codec: 'h264', webcam: false },
  { name: '1080p30 → 720p30, H.264 auto', w: 1280, h: 720, fps: 30, enc: 'auto', codec: 'h264', webcam: false },
  { name: '1080p30 + webcam → 1080p30, H.264 auto', w: 1920, h: 1080, fps: 30, enc: 'auto', codec: 'h264', webcam: true },
  { name: '1080p30 → 1080p30, HEVC auto', w: 1920, h: 1080, fps: 30, enc: 'auto', codec: 'hevc', webcam: false },
  { name: '1080p30 → 1080p30, AV1 auto', w: 1920, h: 1080, fps: 30, enc: 'auto', codec: 'av1', webcam: false },
];

function machine(): string {
  let gpu = 'desconhecida';
  try { gpu = execFileSync('nvidia-smi', ['--query-gpu=name,driver_version', '--format=csv,noheader'], { encoding: 'utf8' }).trim(); } catch { /* no NVIDIA */ }
  return `${os.cpus()[0].model.trim()} (${os.cpus().length} threads), ${(os.totalmem() / 2 ** 30).toFixed(0)} GB RAM, GPU: ${gpu}, ${os.type()} ${os.release()}`;
}

test('export benchmark', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smoove-bench-'));
  const plain = makeFixture(root, { seconds: 10, webcam: false });
  const cam = makeFixture(root, { seconds: 10, webcam: true });
  const app = await electron.launch({ args: ['.'] });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  const rows: string[] = [];
  for (const c of CASES) {
    const out = path.join(root, `bench-${rows.length}.mp4`);
    const r: any = await page.evaluate(async ({ dir, out, c }) => {
      const s = (window as any).smoove;
      const { project } = await s.projects.load(dir);
      const base = await s.settings.get();
      const settings = { ...base.export, container: 'mp4', codec: c.codec, encoder: c.enc, width: c.w, height: c.h, fps: c.fps };
      return await new Promise((resolve) => {
        const off = s.export.onProgress((p: any) => { if (['done', 'error', 'cancelled'].includes(p.phase)) { off(); resolve(p); } });
        s.export.start({ dir, edit: project.manifest.edit, settings, outPath: out }).catch((e: Error) => { off(); resolve({ phase: 'error', message: e.message }); });
      });
    }, { dir: c.webcam ? cam : plain, out, c });
    expect(r.phase, r.message).toBe('done');
    const st = r.stagesMs ?? {};
    const f = (v?: number) => (v === undefined ? '—' : v.toFixed(1));
    rows.push(`| ${c.name} | ${r.encoder} | ${r.renderFps.toFixed(1)} | ${(r.renderFps / c.fps).toFixed(2)}× | ${f(st.decode)} | ${f(st.compose)} | ${f(st.readback)} | ${f(st.pipe)} |`);
  }
  await app.close();
  const md = `# Benchmarks de exportação

Gerado por \`npm run bench\` em ${new Date().toISOString().slice(0, 10)}.

**Máquina:** ${machine()}

Projeto sintético de 10 s (testsrc2 1920×1080 a 30 fps, cursor animado, dois cliques, fundo em malha, zoom automático ligado). "Tempo real" = fps de saída ÷ fps alvo; acima de 1× é mais rápido que a duração do vídeo.

Colunas de etapa: milissegundos médios por quadro.
- **decode**: WebCodecs (tela + webcam)
- **compose**: \`renderFrame\` em Canvas 2D (OffscreenCanvas)
- **readback**: conversão para NV12 na GPU e leitura, com alguns quadros em voo; inclui a espera quando a GPU ou o FFmpeg está atrás. No caminho antigo (\`SMOOVE_NO_GPU_READBACK=1\`), \`getImageData\`
- **pipe**: escrita dos últimos quadros no FFmpeg. No caminho antigo, a espera pela escrita de cada quadro em RGBA

| Caso | Encoder | fps de saída | Tempo real | decode | compose | readback | pipe |
|---|---|---|---|---|---|---|---|
${rows.join('\n')}

## Leitura

Os números valem só para a máquina acima. Rode \`npm run bench\` para medir a sua.
`;
  const file = path.join(__dirname, '../../docs/BENCHMARKS.md');
  const MARK = '<!-- histórico: mantido entre execuções -->';
  const prev = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const hist = prev.includes(MARK) ? prev.slice(prev.indexOf(MARK)) : MARK + '\n';
  fs.writeFileSync(file, md + '\n' + hist);
  console.log(md);
});
