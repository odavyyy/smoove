# Benchmarks de exportação

Gerado por `npm run bench` em 2026-12-20.

**Máquina:** AMD Ryzen 7 5700X 8-Core Processor (16 threads), 32 GB RAM, GPU: NVIDIA GeForce RTX 5060 Ti, 621.47, Windows_NT 10.0.26300

Projeto sintético de 10 s (testsrc2 1920×1080 a 30 fps, cursor animado, dois cliques, fundo em malha, zoom automático ligado). "Tempo real" = fps de saída ÷ fps alvo; acima de 1× é mais rápido que a duração do vídeo.

Colunas de etapa: milissegundos médios por quadro.
- **decode**: WebCodecs (tela + webcam)
- **compose**: `renderFrame` em Canvas 2D (OffscreenCanvas)
- **readback**: `getImageData` (GPU → memória)
- **pipe**: escrita no stdin do FFmpeg, incluindo a espera quando o FFmpeg (conversão RGBA→YUV + encoder) está mais lento

| Caso | Encoder | fps de saída | Tempo real | decode | compose | readback | pipe |
|---|---|---|---|---|---|---|---|
| 1080p30 → 1080p30, H.264 auto | h264_nvenc | 113.0 | 3.77× | 0.3 | 0.3 | 6.0 | 1.9 |
| 1080p30 → 1080p30, H.264 libx264 | libx264 | 109.4 | 3.65× | 0.4 | 0.4 | 6.0 | 1.7 |
| 1080p30 → 1080p60, H.264 auto | h264_nvenc | 130.0 | 2.17× | 0.1 | 0.3 | 5.5 | 1.6 |
| 1080p30 → 720p30, H.264 auto | h264_nvenc | 210.9 | 7.03× | 0.3 | 0.2 | 2.9 | 1.1 |
| 1080p30 + webcam → 1080p30, H.264 auto | h264_nvenc | 110.6 | 3.69× | 0.4 | 0.7 | 5.8 | 1.9 |
| 1080p30 → 1080p30, HEVC auto | hevc_nvenc | 126.6 | 4.22× | 0.3 | 0.3 | 5.3 | 1.7 |
| 1080p30 → 1080p30, AV1 auto | av1_nvenc | 121.9 | 4.06× | 0.3 | 0.3 | 5.4 | 1.8 |

## Leitura

Os números valem só para a máquina acima. Rode `npm run bench` para medir a sua.

<!-- histórico: mantido entre execuções -->
## Decisões medidas

### Canvas da exportação: acelerado por GPU em vez de `willReadFrequently` (2026-12-20)

Mesma máquina, mesmos casos. Com `getContext('2d', { willReadFrequently: true })` o Chromium usa um canvas em software: a composição (escala do vídeo 1080p, sombra com desfoque, fundo) roda na CPU.

| Caso | Canvas em software | Canvas na GPU |
|---|---|---|
| 1080p30 → 1080p30, NVENC | 33.1 fps (compose 25.1 ms, readback 3.1 ms) | 113.0 fps (compose 0.3 ms, readback 6.0 ms) |
| 1080p30 → 1080p60, NVENC | 32.4 fps | 130.0 fps |
| 1080p30 → 720p30, NVENC | 59.2 fps | 210.9 fps |
| 1080p30 + webcam, NVENC | 31.3 fps | 110.6 fps |

O readback fica mais caro na GPU (sincronização GPU→CPU por quadro), mas a composição deixa de ser o gargalo. Com o canvas na GPU, o tempo de "compose" medido é só o envio de comandos; o trabalho real da GPU aparece dentro de "readback".
