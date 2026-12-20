# Changelog

O formato segue [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto usa [versionamento semântico](https://semver.org/lang/pt-BR/).

## [Não lançado]

## [0.1.0] — 2026-12-20

Primeira versão. Projeto derivado do [Mouse Studio](https://github.com/moego0/Mouse-Studio) (MIT); veja [NOTICE.md](NOTICE.md) para o que foi reaproveitado.

### Adicionado
- Gravação de tela inteira, janela ou região, com 24/30/60 fps e escala de resolução, pausar/continuar, contagem regressiva, atalhos globais configuráveis e barra flutuante excluída da própria captura.
- Captura por Desktop Duplication direto no NVENC (sem cópia para a CPU), com fallback testado para GDI e libx264.
- Webcam, microfone e áudio do sistema gravados em paralelo, sincronizados pelo relógio do processo principal, com ajuste fino manual.
- Cursor redesenhado: 7 formas, imagem própria, tamanho, contorno, sombra, brilho, suavização, inclinação no movimento, escala ao clicar e ocultar quando parado.
- Efeitos de clique por botão (onda, ondas, esfera, pressão, holofote) e sons de clique sintetizados.
- Zoom automático com modos independentes: por movimento, por clique (por botão e duplo clique), por inatividade; zoom manual na linha do tempo com curvas de easing; comportamento de borda (travar, elástico, livre).
- Webcam em bolha (círculo, squircle, arredondada, retângulo), espelho, borda, sombra, filtros, fundo desfocado/colorido/removido (MediaPipe), rastreamento de rosto e zoom ao falar.
- Detecção de voz local (DSP) usada para o zoom ao falar, o brilho na borda e para abaixar a música.
- Editor com prévia idêntica à exportação, linha do tempo multipista, dividir, aparar, remover, reordenar, velocidade e rampa de velocidade, desfazer/refazer, avanço quadro a quadro e zoom da linha do tempo.
- Trilha de música com volume, fades, repetição e redução automática quando há voz.
- Exportação em H.264, HEVC, AV1, VP9, ProRes e GIF; NVENC, AMF, Quick Sync, Media Foundation ou CPU (AMF e Quick Sync ainda não verificados em GPUs reais), com teste real de cada encoder e explicação quando há troca automática; modos de qualidade, painel avançado, metadados, trecho; progresso com fps, tempo restante, CPU, memória e GPU.
- Predefinições (demo, tutorial, apresentação, com e sem webcam, 4K, redes sociais), salvar a partir de um projeto, importar e exportar.
- Recuperação de gravações interrompidas por travamento.
- Instalador NSIS e versão portátil para Windows x64 (a versão portátil foi executada; o instalador foi gerado mas ainda não foi executado).

### Segurança e privacidade
- Nenhuma requisição de rede sai do app; a telemetria do MediaPipe é bloqueada.
- Câmera e microfone só são abertos quando o usuário escolhe um dispositivo.
