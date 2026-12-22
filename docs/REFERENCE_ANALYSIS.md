# Engenharia reversa: Mouse Studio

O Smoove parte do estudo do [Mouse Studio](https://github.com/moego0/Mouse-Studio), de moego0, publicado sob licença MIT. Este documento resume o que o projeto original faz, como faz e onde estão os limites. Tudo aqui vem da leitura do código, no commit clonado em 20/12/2026: `main.js`, `preload.js`, `src/*.js|html|css`, `package.json` e o workflow. O README serviu só como complemento.

## 1. Visão geral

| Item | Original |
|---|---|
| Plataforma | Electron 33, JavaScript puro, sem bundler |
| Tamanho | cerca de 4.300 linhas de código próprio |
| Processos | 1 processo main e 2 janelas: gravador 720x520 e editor 1600x1000 |
| Dependências | `ffmpeg-static` (FFmpeg 6.1.1 *essentials*) e `uiohook-napi` (hook global de mouse) |
| Build | `electron-builder`: NSIS e portable no Windows, DMG e ZIP no macOS |
| CI | `electron-userland/action-electron-builder@v1`, uma action sem manutenção, disparada por tag `v*` |

### 1.1 Arquitetura Electron
- `main.js` concentra tudo do lado Node: gravação, tracking, IPC, exportação e detecção de encoder.
- `preload.js` expõe `window.api` via `contextBridge`, com `contextIsolation: true`, `nodeIntegration: false` e `sandbox: false`.
- O editor recebe os caminhos dos arquivos pela *query string* da URL (`?video=…&cursor=…`) e os carrega com `fetch('file://…')`.
- Permissões: só `media` é concedida (`setPermissionRequestHandler`).

### 1.2 Canais IPC (todos `invoke`/`handle`)
`get-sources`, `start-recording`, `pause-recording`, `resume-recording`, `stop-recording`, `request-media-access`, `save-webcam-media`, `open-editor`, `export-video`, `export-gif`, `get-gpu-encoder`, `export-stream-start`, `export-stream-frame`, `export-stream-finish`, `export-stream-cancel`.

## 2. Sistemas, um a um

### 2.1 Gravação da tela
- O FFmpeg roda como processo filho com `gdigrab` no Windows, `avfoundation` no macOS e `x11grab` no Linux.
- `-draw_mouse 0` / `-capture_cursor 0` deixa o cursor do sistema fora do vídeo. O cursor é redesenhado no editor.
- Os parâmetros são fixos: **30 fps**, `libx264 -preset ultrafast`, `yuv420p` e GOP padrão de 250 quadros, o que deixa o *seek* lento.
- Pausa funciona por segmentos. Cada trecho ativo vira um `.mp4`, e no fim eles são unidos com `concat` e `-c copy`. O processo encerra com `q` no stdin, e há `kill` depois de 2,5 s.
- Janela: o retângulo é obtido com `DwmGetWindowAttribute(DWMWA_EXTENDED_FRAME_BOUNDS)`, via PowerShell + `Add-Type`, e então capturado como região fixa. Se a janela se mover, o retângulo não acompanha.
- Não existe seleção de região, escolha de FPS ou de resolução, nem atalhos globais.
- Os arquivos vão para `./recordings` (dev) ou `userData/recordings`, sem estrutura de projeto.

### 2.2 Movimento do mouse
- `setInterval(16 ms)` + `screen.getCursorScreenPoint()`. São cerca de 60 amostras/s, com *jitter* do timer.
- Conversão: `ponto DIP × scaleFactor − origem da região`. **Em multi-monitor com DPI misto isso fica errado**, porque o DIP de cada monitor tem origem diferente. O correto é `screen.dipToScreenPoint`.
- O relógio é `Date.now()`, e o "tempo ativo" começa no `spawn` do FFmpeg, **antes do primeiro quadro** sair de fato. O cursor fica deslocado pela latência de inicialização do FFmpeg, normalmente de 100 a 400 ms.

### 2.3 Cliques
- `uiohook-napi`, evento `mousedown`. Os botões são mapeados como 1 = esquerdo, 2 = direito, 3 = meio.
- A posição vem de `getCursorScreenPoint()`, e não do evento. `mouseup` não é registrado, então não há duração do clique.

### 2.4 Webcam e microfone
- `getUserMedia` + `MediaRecorder` (WebM VP9/Opus) no renderer do gravador, iniciados antes do FFmpeg.
- Ao parar, o blob inteiro vai por IPC como `ArrayBuffer`. O main grava o `.webm` e transcodifica para MP4 com GOP 15 (para *seek*).
- **Sincronização:** não há timestamp comum. O editor reescala o tempo da webcam pela razão `duraçãoWebcam / duraçãoTela`, o que corrige a deriva só em primeira ordem e ignora o deslocamento de início.
- Não há áudio do sistema.

### 2.5 "Auto Zoom"
```js
if (st.autoZoom && cur) { targetScale = st.zoomLevel; focusX = cur.x; focusY = cur.y; }
st._smoothScale = lerp(st._smoothScale, targetScale, smoothness)   // só no preview
```
- Na prática é um **zoom constante** que segue o cursor sempre que existe dado de cursor. Não há lógica de aproximar ou afastar, tempo de permanência, reação a clique ou inatividade, nem keyframes.
- O `lerp` é por quadro de `requestAnimationFrame`, então depende da taxa de quadros do monitor.
- **Bug:** a exportação chama `drawFrame(t, …, advance=false)`, que **zera a suavização** (`_smoothScale = targetScale`). O vídeo exportado não tem a suavização do zoom nem a do cursor, ou seja, **a prévia é diferente da exportação**.

### 2.6 Composição (Canvas 2D)
- O fundo pode ser gradiente, papel de parede, cor ou imagem. Seguem *padding*, *card* com cantos arredondados e sombra, vídeo com zoom recortado no *card*, animação de clique (orb, ripple ou pressure), cursor vetorial (arrow, pointer, dot ou ring) e webcam PiP (círculo ou retângulo arredondado, espelho, arrastar).
- O canvas é fixo em 1920 de largura ou altura. O tamanho dos elementos usa `w/1920`.

### 2.7 Timeline
- É um modelo de segmentos `{srcStart, srcEnd, speed}`, com dividir, apagar, reordenar por arrastar, aparar pelas alças, velocidade em ciclos de 1/1,5/2/4x, undo/redo por *snapshot* (até 100) e *scrub*.
- Há só uma trilha visível. Não há zoom de timeline, *speed ramp*, trilha de música nem keyframes.

### 2.8 Áudio da exportação
- `OfflineAudioContext` a 48 kHz mistura o mic, decodificado do WebM e remontado por segmento com fades de 5 ms, e os cliques sintetizados (ruído em banda + tom), ou uma amostra `mouseclick.mp3`.
- O resultado é um WAV PCM16 enviado ao FFmpeg. Em trechos acelerados o mic muda de tom (`playbackRate`).

### 2.9 Renderização e exportação
- Para cada quadro: `video.currentTime = t`, espera `seeked`, `drawFrame` num canvas, `canvas.toBlob('image/jpeg', 0.92)`, IPC, `ffmpeg -f image2pipe -vcodec mjpeg`.
- **Compressão dupla com perdas** (JPEG e depois H.264), *seek* de `<video>` sem precisão de quadro, pipeline de 1 quadro de profundidade, tudo no renderer do editor. A interface fica disputando CPU com a exportação.
- Os formatos são MP4 (H.264), WebM (VP9) e GIF (paleta em 2 passes). As resoluções são Original, 1080p e 720p, e o FPS é 30 ou 60.

### 2.10 Detecção de encoder
```js
if (str.includes('h264_nvenc')) cachedHwEncoder = 'h264_nvenc'; else if (str.includes('h264_qsv')) …
```
- É só uma **busca de texto** em `ffmpeg -encoders`. O build do FFmpeg traz NVENC, AMF, QSV e MF compilados, **independentemente do hardware**.
- Numa máquina AMD, ele escolheria `h264_nvenc` e a exportação falharia, sem recuo para outro encoder e sem explicação. Só existe H.264 acelerado.

## 3. Problemas e limitações confirmados

| # | Problema | Efeito |
|---|---|---|
| 1 | Exportação sem suavização (`advance=false`) | A prévia é diferente do arquivo final |
| 2 | Zoom constante, sem decisão de quando aproximar | Não existe "auto zoom" de verdade |
| 3 | Detecção de encoder por texto | Falha em GPUs que não são NVIDIA, sem recuo |
| 4 | JPEG → IPC → MJPEG | Perda de qualidade e gargalo de CPU |
| 5 | *Seek* por `<video>` | Quadros imprecisos e exportação lenta |
| 6 | Relógio do cursor começa no *spawn* | Cursor e cliques adiantados em relação ao vídeo |
| 7 | Webcam alinhada por razão de durações | Deslocamento de início não corrigido |
| 8 | 30 fps fixos, GOP longo | Sem 60 fps e editor lento para buscar |
| 9 | `DIP × scaleFactor` | Coordenadas erradas em multi-monitor com DPI misto |
| 10 | Sem projeto, sem persistência | Ajustes e edição se perdem ao fechar |
| 11 | Undo só para segmentos | Mudanças de estilo não podem ser desfeitas |
| 12 | Exportação no renderer da interface | A interface compete com a renderização |
| 13 | Action de release abandonada | O CI pode quebrar |

## 4. Licença e ativos

- O **código** é MIT: pode ser usado, modificado e redistribuído desde que o aviso de copyright e a licença sejam mantidos. O Smoove mantém o aviso em `LICENSE` e `NOTICE.md` e marca os arquivos derivados com cabeçalho.
- **`backgrounds/*.jpg`** são papéis de parede do Windows e do macOS, de propriedade da Microsoft e da Apple. **Não estão cobertos pela MIT do autor e não foram reutilizados.** O Smoove gera os próprios fundos de forma procedural.
- **`assets/mouseclick.mp3`** tem procedência não documentada e **não foi reutilizado**. Os sons Suave e Pop são sintetizados; Mouse, Mouse silencioso e Trackpad são amostras CC0 do SFX Kit (Wyzowl).
- O `ffmpeg-static` distribui um binário FFmpeg sob **GPL** (build gyan.dev com libx264 e libx265). Quem redistribui precisa repassar o aviso, o que está feito em `THIRD_PARTY_NOTICES.md`.

## 5. O que aproveitar, modificar ou reescrever

| Componente | Decisão | Justificativa |
|---|---|---|
| Ideia de capturar sem o cursor do SO e redesenhá-lo | **Aproveitar (conceito)** | É a decisão central certa |
| Gravação por segmentos com `q` no stdin e `concat -c copy` | **Modificado** | Mantido, mas com `ddagrab` (Desktop Duplication, GPU) + encoder de hardware, FPS configurável, GOP curto e marcação de início por `-progress` |
| Retângulo da janela via DWM | **Modificado** | Mesma API (`DWMWA_EXTENDED_FRAME_BOUNDS`), num script PowerShell reescrito |
| Lista de fontes por `desktopCapturer` | **Modificado** | Inclui `display_id` e mapeamento para a saída DXGI |
| Cursor por `setInterval` | **Reescrito** | Eventos `mousemove` do uiohook, com coordenadas físicas do próprio evento |
| Cliques via uiohook | **Modificado** | `mousedown` e `mouseup`, posição do evento e duração |
| Webcam/mic com MediaRecorder | **Modificado** | Mantido, com relógio de época comum e intervalos de pausa por fluxo |
| Composição em `drawFrame` com estado | **Reescrito** | `renderFrame(projeto, t)` puro, com trajetória de câmera pré-calculada |
| Auto zoom | **Reescrito** | Solver de câmera com 4 modos independentes (movimento, inatividade, clique, manual) |
| Desenho do cursor (arrow, pointer, dot, ring) | **Modificado** | As formas vetoriais foram redesenhadas e ampliadas, com cor, contorno, brilho, inclinação e presets |
| Animações de clique (ripple, orb, pressure) | **Modificado** | Ideias mantidas, parâmetros novos e estilos por botão |
| PiP da webcam (círculo ou retângulo, arrastar, espelho) | **Modificado** | Mais formas, borda, sombra, filtros, recorte por rosto, remoção de fundo |
| Modelo de segmentos e mapeamento saída→fonte | **Aproveitado e ampliado** | Mesma matemática base, com *speed ramp* e trilhas |
| Undo por *snapshot* | **Reescrito** | Histórico cobre o estado de edição inteiro |
| Mixagem com `OfflineAudioContext` e sons de clique (sintetizados e amostras CC0) | **Modificado** | Presets de síntese com atribuição; trilhas de música, áudio do sistema, *ducking* e fades |
| Exportação JPEG por IPC | **Reescrito** | Janela de renderização oculta, decodificação WebCodecs, RGBA bruto direto para o FFmpeg |
| Detecção de encoder | **Reescrito** | Teste real de inicialização e codificação para cada encoder, com motivo da falha |
| Workflow de release | **Reescrito** | `electron-builder` chamado direto, com testes no CI |

## 6. Tecnologias melhores para cada caso

| Área | Escolha no Smoove | Motivo |
|---|---|---|
| Captura no Windows | `ddagrab` (DXGI Desktop Duplication) → `h264_nvenc`/`hevc_nvenc` sem cópia para a CPU | **Testado nesta máquina:** 1920x1080 a 60 fps com `draw_mouse=0` |
| Captura alternativa | `gdigrab` | Funciona em qualquer Windows |
| Decodificação na exportação | WebCodecs `VideoDecoder` + `mp4box.js` | Decodificação por hardware e quadros exatos, sem *seek* do `<video>` |
| Composição | Canvas 2D (acelerado por GPU no Chromium/Skia) | Transformações, recortes e `drawImage` na GPU, sem shaders próprios |
| Codificação | FFmpeg com encoder testado: NVENC, AMF, QSV, MF, VideoToolbox, x264, x265, SVT-AV1, libaom, VP9, ProRes | Escolha automática com recuo |
| Rosto | MediaPipe Tasks Vision `FaceDetector` (BlazeFace), local, WASM + GPU | Leve e roda totalmente offline |
| Remoção de fundo | MediaPipe `ImageSegmenter` (selfie segmenter) | Local |
| VAD | VAD próprio por DSP: energia na banda de voz, piso de ruído adaptativo, *spectral flatness* e histerese | Determinístico, testável e sem modelo externo |

## 7. Funcionalidades novas viáveis sem comprometer o desempenho

Como cursor, cliques, rosto e voz são gravados como **trilhas de dados**, os efeitos são calculados depois da gravação. O custo de gravar não muda, e tudo pode ser reconfigurado sem gravar de novo. A prévia ao vivo é opcional e roda numa janela separada do processo de captura.
