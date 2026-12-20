# Plano de implementação e estado

Cada etapa só foi dada como pronta depois de verificada. A coluna "Verificação" diz como.

| # | Etapa | Estado | Verificação |
|---|---|---|---|
| 1 | Engenharia reversa do Mouse Studio | ✅ | [REFERENCE_ANALYSIS.md](REFERENCE_ANALYSIS.md) |
| 2 | Arquitetura (estágios separados: captura, prévia, composição, exportação) | ✅ | [ARCHITECTURE.md](ARCHITECTURE.md) |
| 3 | Núcleo puro em TypeScript: linha do tempo, relógio, solver de câmera, cursor, VAD, enquadramento, encoders, predefinições | ✅ | 58 testes unitários |
| 4 | Captura: ddagrab + NVENC sem cópia, fallback gdigrab/x264, segmentos por pausa, mouse com uiohook | ✅ | e2e de gravação real (cursor alinhado, duração = tempo real) |
| 5 | Teste real de encoders com fallback explicado | ✅ | teste de integração; tabela em Ajustes |
| 6 | Exportação: WebCodecs → `renderFrame` → FFmpeg; mixagem de áudio em filter_complex | ✅ | e2e com 7 famílias de codec |
| 7 | Interface: Início, Gravar, Editor (prévia, linha do tempo, inspetor), Exportar, Ajustes, HUD, seleção de região | ✅ | e2e de interface com capturas de tela |
| 8 | Webcam/mic/áudio do sistema no renderer, com relógio sincronizado ao processo principal | ✅ | e2e com dispositivos falsos |
| 9 | Análises locais: VAD em Worker, rosto com MediaPipe | ✅ | e2e (pipeline); qualidade com pessoas reais não avaliada |
| 10 | Segurança contra travamento: lock, fragmentos com flush, watchdog do FFmpeg, recuperação | ✅ | e2e que mata o processo principal |
| 11 | Desempenho: benchmark por etapa; canvas na GPU | ✅ | [BENCHMARKS.md](BENCHMARKS.md) (33 → 113 fps em 1080p) |
| 12 | Privacidade: sem rede, telemetria do MediaPipe bloqueada | ✅ | CSP + bloqueio no processo principal; registrado no log |
| 13 | Empacotamento: NSIS + portátil, recursos fora do asar | ✅ | teste do app empacotado |
| 14 | GitHub: README, licenças, CI, release em rascunho | ✅ escrito / ⏳ CI nunca rodou | repositório ainda não publicado |

## Próximos passos sugeridos

1. Testar em monitores com escala 125%/150% e com dois monitores (alinhamento do cursor).
2. Testar AMF e Quick Sync em GPUs AMD e Intel reais.
3. Avaliar o VAD com gravações reais em ambientes ruidosos e ajustar os padrões.
4. Codificar na GPU sem cópia: WebCodecs `VideoEncoder` a partir do canvas, com o FFmpeg só multiplexando. Isso elimina a etapa mais cara hoje (leitura do quadro + conversão RGBA → YUV na CPU).
5. Áudio com rampa de velocidade contínua (hoje usa a velocidade média do trecho).
6. Captura para macOS (ScreenCaptureKit) e Linux (PipeWire).
