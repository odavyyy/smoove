# Vale a pena sair do Electron para Rust?

**Resposta curta: não agora.** O que pesa no Smoove já roda em código nativo ou na GPU. Trocar o Electron por Tauri ou por um app todo em Rust economizaria tamanho de instalador e memória, mas obrigaria a reescrever justamente a parte que hoje funciona bem e está testada: a prévia e a exportação, que precisam gerar o mesmo quadro. O caminho melhor é **Electron + Rust só onde ele resolve algo concreto**.

Números medidos nesta máquina (Windows 11, RTX 5060 Ti) em 20/12/2026.

## Onde o tempo e a memória vão hoje

| Parte | Roda em | Electron atrapalha? |
|---|---|---|
| Captura de tela | FFmpeg, Desktop Duplication → NVENC, sem passar pela CPU | Não. Já é nativo |
| Codificação do vídeo final | FFmpeg (NVENC/x264/…) | Não |
| Composição (zoom, cursor, webcam) | Canvas na GPU, **0,3 ms por quadro** em 1080p | Não |
| Decodificação dos vídeos | WebCodecs, decodificador de hardware | Não |
| Rosto e fundo da webcam | MediaPipe na GPU | Não |
| Copiar o quadro da GPU para a CPU + converter para o encoder | CPU, **≈6 ms por quadro**: é a etapa mais cara | Em parte. Dá para resolver **dentro do Electron** (WebCodecs `VideoEncoder` ou NV12 na GPU) |

Exportação 1080p: **113 fps, 3,8× mais rápido que o tempo real.** O app está fluido porque o trabalho pesado já não passa pelo JavaScript.

## O que mudaria com Tauri ou Rust puro

**Ganhos:**

- **Instalador menor.** Hoje são 144 MB. O runtime do Electron (Chromium + Node) é cerca de 310 MB descompactado, ou 66% do app. Com Tauri, que usa o WebView2 já instalado no Windows, o instalador cairia para algo como **50 a 60 MB**. Desse total, 79 MB descompactados são do FFmpeg, que continuaria necessário. *Estimativa, não medida.*
- **Menos memória parado.** Hoje são **449 MB** privados em 6 processos, com o app aberto sem fazer nada. O WebView2 também é Chromium com vários processos, então a economia seria menor do que parece: algo como 100 a 200 MB. *Estimativa.*
- **Captura nativa com Windows Graphics Capture.** Grava janelas mesmo cobertas por outras e acompanha quando elas se movem. Isso **não exige sair do Electron**: dá para fazer como módulo Rust dentro do app atual (napi-rs).

**Custos:**

- **A exportação teria que ser refeita.** Hoje uma janela oculta do Chromium compõe cada quadro e o manda direto para o FFmpeg pelo Node. Num WebView sem Node, cada quadro 1080p (8,3 MB) teria que atravessar o IPC até o Rust. A 113 fps isso dá cerca de 940 MB/s, e o IPC do Tauri não aguenta. A saída seria reescrever o compositor em Rust (wgpu). Para a prévia continuar idêntica à exportação, ela também teria que vir do Rust.
- **Volume de código.** O que teria de ser refeito:
  - processo principal, ≈2.150 linhas;
  - compositor, exportação e decodificação, ≈940 linhas;
  - captura de áudio do sistema, que hoje usa o loopback do Electron e passaria para WASAPI;
  - lista de janelas com miniaturas;
  - hook do mouse.

  A interface (≈2.500 linhas) e o núcleo de regras (≈1.870 linhas) poderiam ficar. São **semanas a meses**, com o risco de quebrar o que já está testado: sincronia, recuperação após travamento, exportação em 7 formatos.
- **Nada disso deixa a gravação ou a exportação mais rápidas**, porque elas já são nativas.

## Recomendação

1. **Ficar no Electron.**
2. **Cortar o tamanho onde ele não é do Electron.** Já feito hoje: o MediaPipe ia duplicado no pacote e havia 37 MB de um arquivo que o app não usa. O instalador caiu de 164 para **144 MB**, e o teste do app empacotado continua passando.
3. **Atacar o gargalo da exportação dentro do Electron:** codificar com `VideoEncoder` (WebCodecs, hardware) ou converter para NV12 na GPU. Isso remove a etapa de 6 ms por quadro sem trocar de plataforma.
4. **Rust só como módulo** (napi-rs), quando precisar de algo que o FFmpeg não faz bem. O primeiro candidato é capturar uma janela coberta ou em movimento (Windows Graphics Capture). A interface `CaptureBackend` já está pronta para receber esse módulo.
5. **Rever a questão** se o tamanho do instalador ou a memória virarem reclamação real de usuários, ou quando o compositor precisar ir para a GPU nativa por outro motivo. Nesse ponto, Tauri + núcleo Rust passa a fazer sentido.
