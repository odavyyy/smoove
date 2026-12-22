# Arquitetura do Smoove

## Princípios

1. **Captura bruta separada de efeitos.** Na gravação ficam só o vídeo da tela sem cursor, a webcam, o mic, o áudio do sistema e as trilhas de dados: cursor, cliques e marcação de tempo. Zoom, cursor estilizado, rastreamento facial e VAD são calculados depois e podem ser refeitos sem gravar de novo.
2. **Renderização determinística.** `renderFrame(projeto, t)` é uma função pura. A trajetória da câmera, a do cursor suavizado e o recorte da webcam são **pré-calculados** sobre a linha do tempo inteira, com passo fixo. Prévia, *scrub* e exportação produzem o mesmo quadro para o mesmo `t`, o que corrige o bug nº 1 do original.
3. **Nada de controle morto.** Uma funcionalidade só aparece na interface quando funciona. O que não está pronto fica listado em `LIMITATIONS.md`.
4. **Local-first.** Nenhum dado sai da máquina. Os modelos de IA são empacotados com o app, sem CDN.

## Os quatro estágios

```
1. Captura original   FFmpeg (ddagrab/gdigrab) + MediaRecorder + uiohook  →  projeto/media, projeto/tracks
2. Prévia processada  renderer do editor: <video> + renderFrame() em Canvas 2D, em tempo real
3. Composição final   janela oculta de render: WebCodecs decodifica quadro a quadro + renderFrame()
4. Exportação         NV12 (convertido na GPU) ou RGBA bruto → stdin do FFmpeg → encoder testado (NVENC/AMF/QSV/x264/…)
```

A prévia ao vivo durante a gravação é opcional, roda numa janela HUD separada e não toca no processo de captura.

## Processos

| Processo | Responsabilidade |
|---|---|
| **main** (`src/main`) | Janelas, IPC, gravação (FFmpeg), hook de entrada (uiohook), atalhos globais, projetos em disco, sondagem de encoders, logs |
| **renderer da UI** (`src/renderer/app`) | Início, gravação, editor, webcam, áudio, efeitos, exportação, configurações |
| **janela de render** (`src/renderer/worker`) | Oculta, sem UI. Decodifica, compõe e envia quadros direto ao FFmpeg pelo próprio preload, sem passar pelo main. Uma exportação pesada não congela a UI |
| **overlay** (`src/renderer/overlay`) | Seleção de região em tela cheia transparente |
| **hud** (`src/renderer/hud`) | Barra flutuante durante a gravação (tempo, pausar, parar, cancelar), excluída da captura com `setContentProtection`. A prévia ao vivo opcional fica na tela Gravar |
| **watchdog** | Electron em modo Node, um por segmento de captura: encerra o FFmpeg se o processo principal morrer |

## Módulos

```
src/shared/     branding.ts, project.ts (tipos), defaults.ts, ipc.ts (contrato)
src/core/       TypeScript puro, sem DOM nem Node, testado com Vitest
  math/         easing.ts, spring.ts, track.ts (trilhas amostradas)
  annotations.ts (texto, seta, caixa, destaque, ocultar: tempo da fonte + coordenadas da tela)
  time/         timeline.ts (segmentos, velocidade, rampas, mapeamentos), clock.ts (época ↔ tempo de mídia), autocut.ts (pausas)
  camera/       solver.ts (zoom por movimento, clique, inatividade e manual)
  cursor/       smoothing.ts (suavização determinística, cliques)
  webcam/       framing.ts (rosto + voz → recorte suavizado)
  audio/        vad.ts (VAD por DSP), mixgraph.ts (filter_complex do FFmpeg)
  export/       encoders.ts (catálogo + argumentos), job.ts (linha de comando da exportação)
  project/      manifest.ts (validação/mescla), presets.ts
  capture/      tracks.ts (eventos brutos → trilhas de cursor e cliques)
src/main/       index.ts (janelas, IPC, atalhos, permissões, bloqueio de rede), settings.ts, protocol.ts, logger.ts,
                analysis.ts (picos do áudio e mudanças na tela, pelo FFmpeg),
                updater.ts (busca/baixa/confere atualizações numa sessão de rede própria, só GitHub por HTTPS)
src/core/update release.ts (regras puras: versão, arquivo certo para cada tipo de instalação, SHA256SUMS)
  ffmpeg/       path.ts, probe.ts, run.ts
  capture/      screen.ts (FFmpeg + watchdog), input.ts (uiohook), targets.ts (telas/janelas/regiões), session.ts (sessão, lock, recuperação), clock.ts
  project/      store.ts
  export/       manager.ts (janela oculta de render, métricas)
src/preload/    index.ts (API da UI), worker.ts (API do encoder para a janela de render)
src/renderer/
  app/          main.ts, store.ts (estado + desfazer), controls.ts + panels.ts (inspetor por esquema),
                player.ts (prévia), stage.ts (arrastar na prévia), cuts.ts, notes.ts, timeline.ts, capture.ts (webcam/mic/sistema), views/
  render/       scene.ts, compositor.ts (renderFrame compartilhado pela prévia e pela exportação), annotations.ts
  media/        mp4source.ts (mp4box + WebCodecs, quadro exato)
  analysis/     vision.ts (MediaPipe), run.ts, vad.worker.ts
  audio/        clicks.ts
  worker/       main.ts (exportação), nv12.ts (RGBA → NV12 e leitura por WebGPU)
  hud/ overlay/
```

## Formato do projeto

```
<Documentos>/Smoove/Projects/<nome>-<id>/
  project.json          manifesto: esquema, gravação, edição, versão do app
  media/screen.mp4      tela sem cursor, H.264, GOP = fps
  media/webcam.webm     webcam (VP8/VP9)
  media/mic.webm        microfone (Opus)
  media/system.webm     áudio do sistema (loopback), quando suportado
  tracks/cursor.json    [{t,x,y}] em segundos de mídia da tela e pixels do vídeo
  tracks/clicks.json    [{t,x,y,button,dur}]
  tracks/face.json      gerado pela análise
  tracks/vad.json       gerado pela análise
  tracks/activity.json  quando a tela mudou (gerado pela aba Cortes)
```

### Sincronização
Cada fluxo registra uma lista de **intervalos ativos** `{epochStart, epochEnd, mediaStart}` em milissegundos de época, com precisão abaixo de 1 ms (`performance.timeOrigin + performance.now()`):

- **Tela:** o início real do primeiro quadro é estimado pelo `-progress` do FFmpeg, com `época_recebida − out_time` e o mínimo das primeiras amostras. Isso remove a latência de inicialização.
- **Webcam, mic e sistema:** evento `start` e `pause`/`resume` do MediaRecorder.
- **Eventos de entrada:** gravados em época.

Tempo do projeto = tempo de mídia da tela. Para alinhar a webcam a um tempo `t`: `t → época` (pelos intervalos da tela) `→ tempo da webcam` (pelos intervalos da webcam). Há ainda um ajuste manual de sincronia por trilha no editor.

## Solver de câmera (auto zoom)

1. **Alvos por modo**, amostrados a 60 Hz no tempo da fonte:
   - *Movimento*: janela deslizante da atividade do cursor. Se a caixa da atividade cabe na viewport com zoom, aproxima no centro dela. O recentro só acontece quando o cursor sai da zona segura (distância mínima). Afasta quando a atividade se espalha, depois do tempo de permanência.
   - *Inatividade*: cursor parado por mais de N segundos dispara a ação escolhida: aproximar, manter, voltar ao original ou congelar o acompanhamento.
   - *Clique*: cada tipo (esquerdo, direito, meio, duplo) tem zoom, duração e ativação próprios.
   - *Manual*: keyframes com posição, zoom, duração, curva e tempo de transição.
   - Prioridade: manual > clique > inatividade > movimento > neutro. Os modos podem ser ligados e desligados de forma independente.
   - Como a análise é offline, o solver pode **antecipar** o movimento (*lookahead*).
2. **Suavização**: mola criticamente amortecida com passo fixo e velocidades distintas para aproximar e afastar. Keyframes manuais usam a curva escolhida, sem mola.
3. **Bordas**: limitar ao quadro, livre (mostra o fundo) ou elástico.
4. **Preencher**: quando a gravação enche um formato diferente, só uma parte da tela cabe por vez. O repouso da câmera deixa de ser o centro e passa a seguir o cursor, com zona morta de 30% e 0,35 s de antecipação.

## Exportação

- `encoders.ts` define, para cada codec (H.264, HEVC, AV1, VP9, ProRes, GIF), os candidatos em ordem de preferência e como traduzir os modos de qualidade (CRF/CQ/QP/bitrate), presets, perfis e pixel format para cada encoder.
- `probe.ts` testa cada encoder de verdade, com `testsrc2` → 15 quadros → `-f null`, e guarda em cache (versão do FFmpeg + driver) o resultado e o motivo da falha.
- O FFmpeg é encerrado pelo stdin ou por `kill` no cancelamento, e o arquivo parcial é apagado.
- O progresso combina os quadros compostos (render) e o `-progress pipe:1` (encoder), mostrando FPS, velocidade e ETA. O uso de CPU vem de `app.getAppMetrics()` e o de GPU de `nvidia-smi`, quando presente.

## O que é acelerado de verdade pela GPU

| Operação | Onde roda |
|---|---|
| Captura (ddagrab) e codificação NVENC/AMF/QSV | GPU (D3D11 → encoder, sem cópia para a CPU, quando o encoder é de hardware) |
| Decodificação do vídeo fonte na exportação | GPU via WebCodecs, quando o Chromium oferece decodificador de hardware |
| Composição Canvas 2D (transformações, recorte, sombra, desenho de vídeo) | GPU (Skia/Chromium), desde que o canvas **não** use `willReadFrequently` (isso força software; medido: 25 ms → 0,3 ms por quadro em 1080p, ver BENCHMARKS.md). Sem GPU disponível, o Chromium cai para software sozinho |
| Conversão RGBA → NV12 (BT.709) e leitura do quadro | GPU (WebGPU) com quatro quadros em voo: a cópia para a CPU continua existindo, mas é menor e não trava a composição. Vale para H.264, HEVC, AV1 e VP9 em 8 bits |
| Caminho alternativo (sem WebGPU, ProRes, GIF, 10 bits, transparente) | `getImageData` + conversão na **CPU** (swscale do FFmpeg). `SMOOVE_NO_GPU_READBACK=1` força esse caminho |
| Captura com encoder de CPU (libx264) | ddagrab na GPU + `hwdownload` para a CPU |
| Detecção facial e segmentação | GPU (WebGL delegate) quando disponível, senão CPU (WASM) |
| VAD e mixagem de áudio | CPU (são baratos) |

## Decisão de stack (20/12/2026)

**Decidido:** interface em Electron e, quando necessário, núcleo nativo em Rust carregado via [napi-rs](https://napi.rs/), o mesmo modelo do Discord e do VS Code. O pipeline original do Mouse Studio (seek por quadro em `<video>`, `canvas.toBlob` JPEG, IPC, `-f mjpeg`) **não** foi portado.

**Por que não Tauri agora:** o WebView2 também é Chromium (câmera, WebCodecs e MediaPipe funcionam nele), mas não tem Node. Hoje a janela oculta de render manda cada quadro direto ao FFmpeg pelo Node (≈940 MB/s em 1080p a 113 fps); sem isso, o compositor e a prévia teriam que ser reescritos em Rust. O áudio do sistema também depende do loopback do Electron. O que pesa já é nativo, então a troca reduziria tamanho e memória, mas não velocidade. Análise com números em [ELECTRON_VS_RUST.md](ELECTRON_VS_RUST.md).

Como cada diretriz está no código hoje:

| Diretriz | Estado | Onde |
|---|---|---|
| Exportar sem seek/JPEG/mjpeg; decodificar com WebCodecs; quadros crus ao FFmpeg | **Feito.** `VideoDecoder` + mp4box, quadro exato; RGBA bruto no stdin do FFmpeg | `renderer/media/mp4source.ts`, `renderer/worker/main.ts` |
| Compor em WebGL/WebGPU num worker | **Composição: adiado, com medição** (Canvas 2D já roda na GPU). **Conversão e leitura: feito** em WebGPU, que era onde estava o custo. O próximo passo possível é codificar com `VideoEncoder` do WebCodecs | `docs/BENCHMARKS.md` |
| Encoder testado de verdade, com fallback explicado | **Feito**, inclusive AMF (`h264_amf`, `hevc_amf`, `av1_amf`), mas **AMF ainda não foi testado em hardware AMD**. O relatório de diagnóstico serve para isso | `main/ffmpeg/probe.ts`, `main/diagnostics.ts` |
| gdigrab só como fallback | **Feito.** A captura principal é Desktop Duplication (`ddagrab`) → NVENC sem cópia | `main/capture/screen.ts` |
| Captura abstrata para trocar sem reescrever | **Feito.** `CaptureBackend`; a sessão não sabe qual implementação usa | `main/capture/backend.ts` |
| Módulo Rust (`/native`, napi-rs) com Windows Graphics Capture (crate `windows-capture`), sem cursor, e hook de mouse com timestamps de alta precisão | **Planejado, não iniciado.** Esta máquina não tem o toolchain do Rust. Hoje o hook é o `uiohook-napi`, com timestamps no relógio do processo principal (precisão de ~1 ms; ver `capture/clock.ts`) | — |
| Zoom/cursor com suavização determinística por tempo, a mesma função na prévia e na exportação, com testes | **Feito.** Funções puras de `t` com passo fixo, sem lerp por quadro | `core/cursor/smoothing.ts`, `core/camera/solver.ts`, `tests/unit` |
| VAD com Silero (onnxruntime-web), local | **Planejado.** Hoje o VAD é DSP próprio (energia, planura espectral, harmonicidade). Validado só com sinais sintéticos | `core/audio/vad.ts` |
| Rosto com MediaPipe Face Landmarker | **Planejado.** Hoje usa o FaceDetector (BlazeFace), que dá caixa e 6 pontos | `renderer/analysis/vision.ts` |
| Fundo da webcam com MediaPipe Image Segmenter (selfie) | **Feito** | `renderer/analysis/vision.ts` |
| Gestos de mão (Gesture Recognizer/Hand Landmarker) | **Planejado, depois de rosto e VAD.** Ver abaixo | — |
| Whisper | **Fora do escopo agora.** Não serve como VAD (é transcrição, pesado e com latência). Fica como recurso futuro opcional para legendas automáticas e corte de silêncios | — |

### Plano do módulo nativo de captura

1. Crate `native/smoove-capture` (napi-rs) que implementa `CaptureBackend` com a crate `windows-capture`.
   - Cursor desligado (`CursorCaptureSettings::WithoutCursor`) e borda amarela desligada onde o Windows permitir.
   - Quadros D3D11 entregues direto ao encoder de hardware.
2. Hook de mouse no mesmo módulo, com `QueryPerformanceCounter` na thread do hook, convertido para o relógio de `capture/clock.ts`.
3. Entra em `createCaptureBackend` como `'wgc'`. Hoje esse valor é recusado com uma mensagem clara, para não cair em silêncio em outro backend.
4. Vantagem esperada sobre o ddagrab: captura de **janela** mesmo coberta por outra e acompanhando quando ela é movida, que hoje é uma limitação.

### Gestos de mão (planejado)

- Só **gestos específicos mantidos por cerca de 0,5 s com histerese**, nunca "qualquer movimento". Exemplos: mão aberta = zoom na webcam, punho = volta, joinha = marcador na linha do tempo.
- Cada gesto é mapeável para uma ação e pode ser desligado individualmente.
- Roda localmente, com a mesma pilha do Face Landmarker.
