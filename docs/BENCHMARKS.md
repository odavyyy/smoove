# Benchmarks de exportação

Gerado por `npm run bench` em 2026-12-22.

**Máquina:** AMD Ryzen 7 5700X 8-Core Processor (16 threads), 32 GB RAM, GPU: NVIDIA GeForce RTX 5060 Ti, 621.47, Windows_NT 10.0.26300

Projeto sintético de 10 s (testsrc2 1920×1080 a 30 fps, cursor animado, dois cliques, fundo em malha, zoom automático ligado). "Tempo real" = fps de saída ÷ fps alvo; acima de 1× é mais rápido que a duração do vídeo.

Colunas de etapa: milissegundos médios por quadro.
- **decode**: WebCodecs (tela + webcam)
- **compose**: `renderFrame` em Canvas 2D (OffscreenCanvas)
- **readback**: conversão para NV12 na GPU e leitura, com alguns quadros em voo; inclui a espera quando a GPU ou o FFmpeg está atrás. No caminho antigo (`SMOOVE_NO_GPU_READBACK=1`), `getImageData`
- **pipe**: escrita dos últimos quadros no FFmpeg. No caminho antigo, a espera pela escrita de cada quadro em RGBA

| Caso | Encoder | fps de saída | Tempo real | decode | compose | readback | pipe |
|---|---|---|---|---|---|---|---|
| 1080p30 → 1080p30, H.264 auto | h264_nvenc | 161.1 | 5.37× | 0.6 | 0.3 | 4.4 | 0.0 |
| 1080p30 → 1080p30, H.264 libx264 | libx264 | 69.0 | 2.30× | 0.6 | 0.4 | 10.7 | 0.0 |
| 1080p30 → 1080p60, H.264 auto | h264_nvenc | 242.8 | 4.05× | 0.2 | 0.3 | 3.2 | 0.0 |
| 1080p30 → 720p30, H.264 auto | h264_nvenc | 261.4 | 8.71× | 0.3 | 0.3 | 2.7 | 0.0 |
| 1080p30 + webcam → 1080p30, H.264 auto | h264_nvenc | 163.5 | 5.45× | 0.5 | 0.6 | 4.2 | 0.0 |
| 1080p30 → 1080p30, HEVC auto | hevc_nvenc | 130.0 | 4.33× | 0.3 | 0.3 | 6.4 | 0.1 |
| 1080p30 → 1080p30, AV1 auto | av1_nvenc | 201.4 | 6.71× | 0.3 | 0.3 | 3.7 | 0.0 |

## Leitura

Os números valem só para a máquina acima. Rode `npm run bench` para medir a sua.

<!-- histórico: mantido entre execuções -->
## Decisões medidas

### Conversão para NV12 na GPU em vez de `getImageData` + RGBA (2026-12-22)

A versão 0.1.2 e a 0.1.3 foram medidas alternadas, duas vezes cada, no mesmo PC e em seguida. Os valores são fps de saída das duas rodadas.

| Caso | 0.1.2 | 0.1.3 |
|---|---|---|
| 1080p30 → 1080p30, NVENC | 95 e 105 | 147 e 161 |
| 1080p30 → 1080p60, NVENC | 135 e 125 | 169 e 243 |
| 1080p30 → 720p30, NVENC | 206 e 199 | 227 e 261 |
| 1080p30 + webcam, NVENC | 79 e 105 | 148 e 164 |
| 1080p30, HEVC (NVENC) | 86 e 95 | 132 e 130 |
| 1080p30, AV1 (NVENC) | 109 e 98 | 212 e 201 |

Com o encoder de CPU (libx264), o resultado depende do que mais roda no PC: houve rodadas de 24 a 111 fps. Nas rodadas sem carga externa, o caminho novo fez de 88 a 111 fps e o antigo, de 73 a 81. Em 720p o ganho é pequeno porque a leitura já custava pouco.

### Canvas da exportação: acelerado por GPU em vez de `willReadFrequently` (2026-12-20)

Mesma máquina, mesmos casos. Com `getContext('2d', { willReadFrequently: true })` o Chromium usa um canvas em software: a composição (escala do vídeo 1080p, sombra com desfoque, fundo) roda na CPU.

| Caso | Canvas em software | Canvas na GPU |
|---|---|---|
| 1080p30 → 1080p30, NVENC | 33.1 fps (compose 25.1 ms, readback 3.1 ms) | 113.0 fps (compose 0.3 ms, readback 6.0 ms) |
| 1080p30 → 1080p60, NVENC | 32.4 fps | 130.0 fps |
| 1080p30 → 720p30, NVENC | 59.2 fps | 210.9 fps |
| 1080p30 + webcam, NVENC | 31.3 fps | 110.6 fps |

O readback fica mais caro na GPU (sincronização GPU→CPU por quadro), mas a composição deixa de ser o gargalo. Com o canvas na GPU, o tempo de "compose" medido é só o envio de comandos; o trabalho real da GPU aparece dentro de "readback".
