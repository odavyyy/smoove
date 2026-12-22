# Componentes de terceiros

| Componente | Versão | Licença | Uso |
|---|---|---|---|
| [Electron](https://www.electronjs.org/) | 45.8.2 | MIT | runtime do app |
| [FFmpeg](https://ffmpeg.org/) via [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static) | 6.1.1 (build gyan.dev "essentials") / 5.3.0 | **GPL-3.0-or-later** | captura, mixagem de áudio e codificação, como **programa separado** |
| [@mediapipe/tasks-vision](https://github.com/google-ai-edge/mediapipe) | 1.5.0 | Apache-2.0 | detecção facial e segmentação de pessoa |
| Modelos MediaPipe `blaze_face_short_range.tflite`, `selfie_segmenter.tflite` | — | Apache-2.0 | baixados por `npm run models` |
| [mp4box.js](https://github.com/gpac/mp4box.js) | 2.6.0 | BSD-3-Clause | leitura de MP4 para o WebCodecs |
| [uiohook-napi](https://github.com/SnosMe/uiohook-napi) | 1.5.5 | MIT | eventos globais de mouse |
| [Lucide](https://lucide.dev/) | 1.94.0 | ISC | ícones |
| [Geist / Geist Mono](https://vercel.com/font) | — | SIL Open Font License 1.1 (texto em `src/renderer/assets/fonts/OFL.txt`) | fontes da interface |
| Sons de clique do SFX Kit (Wyzowl), via [@fastmotion/sfx](https://www.npmjs.com/package/@fastmotion/sfx) | 0.7.0 | CC0 1.0 (texto em `src/renderer/assets/sounds/LICENSE.txt`) | sons Mouse, Mouse silencioso e Trackpad |

## FFmpeg (GPL)

O instalador do Smoove inclui um executável do FFmpeg compilado com componentes GPL (por exemplo libx264 e libx265). O Smoove não é ligado ao FFmpeg: chama o executável como processo separado, o que é agregação, e o código do Smoove continua sob MIT.

Ao redistribuir o FFmpeg incluído:

- o texto da licença acompanha o binário (`resources/app.asar.unpacked/node_modules/ffmpeg-static/ffmpeg.exe.LICENSE`, também visível em `node_modules/ffmpeg-static/` no código-fonte);
- o código-fonte correspondente está em <https://ffmpeg.org/download.html#get-sources>, e a configuração da build em <https://www.gyan.dev/ffmpeg/builds/>, conforme `ffmpeg.exe.README`.

Quem quiser outro FFmpeg (por exemplo uma build LGPL) pode apontar para ele em **Ajustes → Geral → FFmpeg**.

## MediaPipe e telemetria

A biblioteca do MediaPipe tenta enviar registros de uso para `odml.pa.googleapis.com`. O Smoove bloqueia isso de duas formas: a política de segurança de conteúdo das páginas e um bloqueio de todas as requisições de rede fora de `localhost` no processo principal.
