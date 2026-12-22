# Origem do código

O Smoove é um projeto derivado do **[Mouse Studio](https://github.com/moego0/Mouse-Studio)**, de moego0, licenciado sob MIT. O aviso de copyright e a licença originais estão preservados em [LICENSE](LICENSE).

A análise completa do projeto de referência, com o que foi reaproveitado, modificado ou reescrito e por quê, está em [docs/REFERENCE_ANALYSIS.md](docs/REFERENCE_ANALYSIS.md).

## Arquivos com trechos derivados (modificados)

Cada um tem um cabeçalho dizendo de onde veio a ideia ou o código e o que mudou.

| Arquivo | Origem no Mouse Studio | O que mudou |
|---|---|---|
| `src/core/time/timeline.ts` | modelo de segmentos e velocidade de `editor.js` | reescrito em TypeScript puro e testado; rampas de velocidade contínuas, divisão de rampas, mapeamento saída↔fonte |
| `src/core/cursor/smoothing.ts` | suavização do cursor com mola adaptativa à velocidade | passo fixo e determinístico (prévia = exportação), amostragem Catmull-Rom, estado de inatividade |
| `src/main/capture/screen.ts` | gravação por segmentos a cada pausa, parada com `q`, junção com concat | ddagrab + NVENC sem cópia, fallback testado, época do primeiro quadro estimada pelo `-progress` |
| `src/main/capture/input.ts` | captura de mouse com uiohook | carimbo de tempo na mesma época da captura, cliques com duração e duplo clique, fallback por polling |
| `src/main/capture/targets.ts` | retângulo de janela via DWM | mapeamento DIP → pixels físicos, saídas DXGI, recorte à área de trabalho |
| `src/main/ffmpeg/path.ts` | uso do `ffmpeg-static` com caminho `asar.unpacked` | ordem caminho próprio → incluído → PATH, com versão |
| `src/renderer/render/compositor.ts` | ideias de layout de `editor.js` (drawFrame/drawWebcamBubble): cartão com margem, cantos e sombra sobre o fundo; cursor redesenhado sobre a captura sem cursor; bolha da webcam | reescrito como função pura `renderFrame(cena, t)` usada pela prévia e pela exportação; tamanhos independentes de resolução; formas de cursor, efeitos de clique e estilos de webcam novos |
| `src/renderer/audio/clicks.ts` | sons de clique sintetizados em `audio.js` | sons determinísticos, amostras CC0, renderização da faixa para a exportação |

## O que **não** foi reaproveitado

- Os papéis de parede de fundo e o `mouseclick.mp3` do repositório de referência não foram copiados (origem/licença incerta). Os sons de clique Suave e Pop são sintetizados; Mouse, Mouse silencioso e Trackpad são amostras CC0 (veja [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
- A interface, o editor, a linha do tempo, o solver de câmera, a detecção de voz, o rastreamento de rosto, o pipeline de exportação via WebCodecs e o teste de encoders foram escritos do zero.

Todo o restante do código em `src/` é original deste projeto.
