# Limitações conhecidas e o que ainda não foi testado

Este arquivo diz o que o Smoove **não** faz ou **não foi verificado**. Se algo não está aqui nem em [TESTING](#como-foi-testado), não presuma que funciona.

## Plataforma

- **Só Windows.** A captura usa `ddagrab` (Desktop Duplication) ou `gdigrab`, que existem apenas no Windows. Não há captura para macOS ou Linux. O catálogo de encoders lista VideoToolbox (macOS), mas nunca foi executado.
- **Testado em uma única máquina:** Windows 11 Pro, NVIDIA RTX 5060 Ti, **um** monitor 1920×1080 com escala de **100%**.
  - **Vários monitores:** o código mapeia cada tela para a saída DXGI certa, mas só um monitor existia no teste.
  - **Escala de tela (DPI) acima de 100%:** a conversão DIP → pixels físicos está implementada, mas não foi testada. O alinhamento do cursor em 125%/150% pode estar errado.
- **AMD AMF e Intel Quick Sync** (aparecem como "não testado" no app): os argumentos estão implementados e o teste de encoders os detecta. Nesta máquina eles falham, como esperado (não há GPU AMD/Intel), e o fallback funciona. Para validar, use o relatório de **Ajustes → Diagnóstico** numa máquina com essas placas (de preferência com o build de teste, `npm run dist:dev`). A codificação real nessas GPUs **não foi verificada**.
- **Instalador não executado.** O instalador `Smoove-Setup-0.1.4.exe` foi gerado mas nunca rodado (instalação, atalhos, desinstalação). A versão portátil foi aberta uma vez: iniciou, encontrou a saída do Desktop Duplication e testou os encoders com o FFmpeg incluído. A pasta `win-unpacked` passou no teste automatizado do app empacotado.
- **Sem assinatura de código.** O Windows SmartScreen mostra um aviso na primeira execução do instalador.

## Gravação

- **Captura de janela** grava o **retângulo da janela na tela**: o que estiver por cima dela também aparece, e mover a janela durante a gravação não é acompanhado.
- **A região** é escolhida no monitor onde está o mouse.
- **Áudio do sistema** usa a captura de loopback do Chromium (`getDisplayMedia` com `audio: 'loopback'`). Ela foi testada só com dispositivos falsos do Chromium, **não com o áudio real do Windows**.
- **Webcam e microfone** foram testados de ponta a ponta com os dispositivos falsos do Chromium. Uma câmera e um microfone reais não foram usados nos testes automatizados.
- **Webcam e áudio começam cerca de 0,35 s depois da tela**, porque só são iniciados quando a captura de tela confirma o primeiro quadro. O alinhamento usa os relógios, então o resultado fica sincronizado, mas esse trecho inicial não tem webcam nem áudio.
- **Início da gravação:** do clique até a captura começar, leva de 1 a 4 s (inicialização do NVENC e enumeração das saídas DXGI na primeira vez). A tela mostra "Preparando a captura…" enquanto isso.
- **Recuperação após travamento:** a tela é recuperada até o último fragmento gravado (perde no máximo cerca de 1 s). Para webcam e áudio após uma queda, o início é presumido igual ao da tela, porque as marcas de pausa se perdem. Se houve pausas, eles podem ficar dessincronizados e precisam do ajuste manual em **Áudio → Sincronia**.
- **Acima de 60 fps:** o arquivo sai com o fps pedido, mas a captura (Desktop Duplication pelo FFmpeg, `ddagrab`) não entrega todo quadro novo da tela. Medido no PC de teste (tela de 260 Hz, página mudando a cada atualização): 60 fps → 60 quadros diferentes por segundo; 120 → de 70 a 110; 144 → cerca de 80; 240 → de 115 a 165. Os que faltam são repetidos. O cursor, os cliques e o zoom são desenhados a cada quadro na exportação, então esses ficam fluidos em qualquer fps. A exportação a 240 fps foi conferida (o arquivo tem 240 quadros por segundo). Teste: `SMOOVE_HIGH_FPS=1 npx playwright test high-fps`.
- **Só o mouse:** a gravação guarda o movimento e os cliques; o vídeo da tela no projeto é só um fundo cinza de referência. **Se o app travar durante uma gravação só do mouse, ela não é recuperada** (a recuperação procura trechos de vídeo, que esse modo não grava).
- **Prévia ao vivo** mostra a captura crua em baixa taxa (10 fps), **sem** os efeitos. Os efeitos aparecem no editor.

## Análise

- **Detecção de voz (VAD):** algoritmo próprio de DSP (energia por banda, piso de ruído adaptativo, planura espectral, harmonicidade). Foi validado com sinais sintéticos (voz simulada, ruído, cliques de teclado) e com tons. **Não foi avaliado com um conjunto de falas reais em ambientes ruidosos.**
- **Rastreamento de rosto:** o pipeline (MediaPipe FaceDetector, 10 amostras por segundo) roda e foi testado, mas os vídeos de teste não têm rostos. A qualidade do enquadramento com uma pessoa real **não foi avaliada**.
- **Remoção/desfoque do fundo da webcam:** a segmentação roda na prévia e na exportação, inclusive no app empacotado. A qualidade da borda não foi avaliada com pessoas reais.

## Editor e exportação

- **Rampas de velocidade no áudio:** o áudio acompanha a rampa em pedaços de 0,25 s emendados (até 120 por trecho; em rampas com mais de 30 s os pedaços ficam maiores).
- **Cortes automáticos:** dependem da detecção de voz e de uma análise da tela a 4 quadros por segundo em 320×180. Uma mudança muito pequena na tela, sem voz e sem mouse, pode passar despercebida. Testado com gravação sintética, **não com gravações reais longas**. Confira as marcas na linha do tempo antes de aplicar.
- **Ocultar (anotações):** a área é fixa na tela gravada. Se a página rolar ou a janela se mover, ela **não acompanha** o conteúdo. Desfocar e pixelar reduzem a área a poucos blocos, mas para senhas e documentos use **Tapar**. O arquivo original, na pasta do projeto, continua com tudo visível.
- **Anotações na exportação transparente:** não saem; esse modo leva só o cursor e os cliques.
- **Preencher:** uma tela 16:9 em 9:16 mostra só um terço da largura por vez, ampliado cerca de 1,8× em 1080×1920 a partir de uma tela 1080p. Texto pequeno perde nitidez.
- **Câmera 3D:** vale para o vídeo inteiro, não para um trecho. Com o cursor transparente (só o mouse) ela não se aplica. Verificada só numa RTX 5060 Ti e, sem placa, no processador.
- **Sem placa de vídeo, a câmera 3D é lenta:** no PC de teste com a placa desligada, a prévia automática caiu para a qualidade mínima e ficou em cerca de 39 quadros por segundo (4 na qualidade alta), e a exportação em 720p saiu a cerca de 3 quadros por segundo.
- **Placa de vídeo desligada:** prévia e exportação foram testadas. A gravação com ela desligada passa a preferir o encoder de CPU, mas **não foi testada**. A tela ainda é capturada pelo Desktop Duplication; para evitá-lo, escolha GDI em Ajustes → Geral.
- **A prévia pode pular quadros** se a decodificação não acompanhar a reprodução. A exportação nunca pula quadros.
- **O histórico de desfazer** não é salvo: ao fechar o projeto, ele se perde (as edições continuam salvas).
- **Desempenho da exportação:** na máquina de teste, 1080p30 em H.264 pela NVENC sai a cerca de 5× o tempo real (ver [BENCHMARKS.md](BENCHMARKS.md)). A conversão para NV12 na GPU (WebGPU) só foi verificada numa RTX 5060 Ti; ProRes, GIF, 10 bits e a exportação transparente continuam em RGBA. Um caminho todo na GPU (WebCodecs `VideoEncoder`) não foi implementado.
- **GIF** é exportado sem áudio, por definição.
- **ProRes** é codificado na CPU (`prores_ks`).
- **Cursor com fundo transparente:** o canal de transparência dos arquivos foi conferido com o FFmpeg (ProRes 4444 e WebM VP9). **Os arquivos não foram abertos no DaVinci Resolve, Premiere, After Effects nem no OBS.** No WebM, a transparência só aparece em programas que leem o canal alfa do VP9 (o próprio decodificador VP9 padrão do FFmpeg o ignora). Sai sem áudio e sem som de clique. O cursor fica do tamanho escolhido no editor, relativo a uma tela de 1080 linhas, então numa tela 4K ele sai proporcionalmente maior em pixels.

## Atualizações

- **Testado de verdade, versão portátil:** a 0.1.0 portátil publicada no GitHub encontrou a 0.1.1, baixou, conferiu o SHA-256, pediu confirmação, salvou `Smoove-0.1.1-portatil.exe` ao lado (sem apagar a antiga), fechou e a 0.1.1 abriu sozinha (log: "Smoove 0.1.1 starting", "atualizado").
  - Na primeira tentativa o app fechou no meio do download sem deixar erro no log nem relatório de travamento. Não se repetiu nas duas tentativas seguintes e a causa não foi encontrada.
  - Logo depois de publicar, a API do GitHub ainda respondeu "0.1.0" por alguns minutos (cache do GitHub). Nesse intervalo o app diz que está atualizado.
- **Testado com um servidor falso** em 127.0.0.1: verificar, aviso no app, baixar, conferir o SHA-256, recusar soma adulterada e redirecionamento para outro endereço.
- **Não testado de ponta a ponta:** atualizar pelo `.zip` (o app salva o `.zip` novo onde você escolher; você extrai) e abrir o instalador NSIS baixado.
- **Sem assinatura digital:** a única garantia é a soma SHA-256 publicada na mesma versão do GitHub. O Windows (SmartScreen) pode pedir confirmação.
- A build de teste (Smoove Dev) e o código-fonte só avisam; não baixam nada.

## Integração contínua

- Os workflows rodam no GitHub Actions a cada push (typecheck, testes unitários e exportação de ponta a ponta) e a cada tag (gera os arquivos da versão). Os runners do GitHub não têm GPU, então lá a exportação usa os encoders de software. O job de exportação continua marcado como não bloqueante.

## Como foi testado

| Teste | Comando | O que cobre |
|---|---|---|
| Unitários (138) | `npm test` | cortes automáticos, anotações, linha do tempo, relógio/sincronia, solver de câmera, cursor (incluindo balanço e estilos), VAD, enquadramento, encoders, predefinições, manifest, trilhas, grafo de áudio, regras de atualização |
| Teste real de encoders e de áudio | `npm run test:integration` | codificação real com cada encoder do FFmpeg incluído; grafo de áudio com centenas de cortes, rampas e música, medido no arquivo gerado |
| Edição | `npx playwright test editing` | pela interface e no arquivo exportado: cortes automáticos, anotações (a área oculta é medida nos quadros), vertical que segue o cursor, arrastar na prévia |
| Câmera 3D | `npx playwright test camera3d` | ligar pela interface, arrastar anotações com a tela inclinada, prévia igual à exportação |
| Desempenho | `npx playwright test performance` | qualidade da prévia, chave da placa de vídeo e exportação em 3D com a placa desligada |
| GPU × CPU | `npx playwright test gpu-readback` | a exportação pela GPU e pelo caminho antigo mostram a mesma imagem (PSNR) |
| Exportação de ponta a ponta | `npx playwright test export` | 7 famílias de codec, verificadas com o FFmpeg (codec, tamanho, áudio, duração) |
| Gravação real | `npx playwright test record` | captura ddagrab + NVENC, movimento real do mouse via `SendInput`, cursor alinhado, duração = tempo real, exportação |
| Dispositivos | `npx playwright test devices` | webcam + microfone + áudio do sistema (falsos) pela interface, sincronia, VAD e rosto automáticos |
| Travamento | `npx playwright test recovery` | mata o processo principal no meio da gravação, verifica que o FFmpeg parou e recupera o projeto |
| Interface | `npx playwright test shots` | todas as telas, reprodução, divisão, zoom manual, desfazer/refazer, análises, exportação pela interface |
| App empacotado | `SMOOVE_EXE=… npx playwright test packaged` | FFmpeg incluído, modelos, hook do mouse e exportação com desfoque de fundo no build do electron-builder |
| Atualizações | `npx playwright test update` | servidor falso do GitHub: sem versão, atualizado, aviso no app, download conferido por SHA-256, soma adulterada e redirecionamento recusados |
| Cursor exportado | `npx playwright test export-cursor` | estilo Fluido no vídeo exportado: rastro de movimento e ângulo do balanço medido nos quadros (−12° ao parar, volta +3°, acomoda) |
| FPS alto | `SMOOVE_HIGH_FPS=1 npx playwright test high-fps` | grava uma página que muda a cada atualização da tela a 60, 120, 144 e 240 fps e conta os quadros realmente diferentes; exporta a 240 fps e confere os quadros do arquivo |
| Só o mouse | `npx playwright test mouse-only` | gravação real sem captura de tela (mouse e clique reais), exportação transparente em ProRes 4444 e WebM VP9 conferida pixel a pixel: fundo transparente e cursor onde o mouse parou |
| Diagnóstico | `npx playwright test diagnostics` | relatório de encoders gerado de verdade, conteúdo e anonimização |
| Atualizações no app empacotado | `SMOOVE_EXE=… npx playwright test packaged-update` | tipo de instalação detectado de verdade, busca automática sozinha após ~10 s, GitHub real; a troca do portátil 0.1.0 → 0.1.1 foi feita de verdade e conferida pelo log e pelo SHA-256 |
| Desempenho | `npm run bench` | fps e custo por etapa, gravado em BENCHMARKS.md |

> A gravação real move o ponteiro do mouse durante alguns segundos.
