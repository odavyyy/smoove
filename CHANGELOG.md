# Changelog

O formato segue [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto usa [versionamento semântico](https://semver.org/lang/pt-BR/).

## [0.1.4] — 2026-12-29

### Adicionado
- **Câmera 3D** (aba Zoom): a gravação vira um plano no espaço e a câmera muda de ângulo quando o zoom vai para outro lugar, com flutuação lenta, rastro de movimento e desfoque de profundidade. O ângulo pode ser automático ou fixo, e o fundo, preto ou o do projeto. É feita na edição: funciona em gravações antigas e pode ser desligada a qualquer momento.
- **Qualidade da prévia** (ao lado de Exportar e em Ajustes → Desempenho): Alta, Média, Baixa ou Mínima enquanto o vídeo toca. No automático, ela diminui sozinha se o computador não acompanhar. Com o vídeo parado, a imagem volta à qualidade total, e a exportação não muda.
- **Usar a placa de vídeo** (Ajustes → Desempenho): mostra a placa encontrada e permite desligá-la. Vale ao reabrir o app.

### Alterado
- **Prévia mais leve em monitores rápidos:** ela desenhava um quadro a cada atualização do monitor (240 por segundo num monitor de 240 Hz). Agora fica perto de 60.

## [0.1.3] — 2026-12-22

### Adicionado
- **Cortes automáticos** (aba Cortes): encontra as pausas em que ninguém fala, a tela não muda e o mouse não se mexe, marca na linha do tempo e remove ou acelera todas de uma vez. Digitar em silêncio conta como atividade; o cursor de texto piscando, não.
- **Anotações** (aba Anotações): texto, seta, caixa, destaque (escurece o resto) e ocultar (desfocar, pixelar ou tapar). Acompanham o zoom e os cortes.
- **Preencher:** em formatos como 9:16, a gravação pode encher o vídeo inteiro, com a câmera acompanhando o cursor. A predefinição “Redes sociais (vertical)” passou a usar esse modo.
- **Arrastar na prévia:** a webcam e as anotações são movidas e redimensionadas direto no vídeo.
- **Forma de onda** do microfone e do áudio do sistema na linha do tempo.

### Alterado
- **Exportação mais rápida:** a conversão de cor agora é feita na GPU. No PC de teste (RTX 5060 Ti), 1080p30 ficou cerca de 1,5 vez mais rápido em H.264 e HEVC e 2 vezes em AV1 ([medições](docs/BENCHMARKS.md)). Se a GPU falhar, a exportação recomeça sozinha pelo caminho antigo.
- **Rampas de velocidade:** o áudio acompanha a aceleração em vez de usar a velocidade média do trecho.

### Corrigido
- A exportação falhava quando a música baixava em mais de cerca de 100 trechos de fala.
- Exportações com centenas de cortes demoravam dezenas de segundos só para preparar o áudio.
- Exportar só uma parte de um trecho com rampa usava a velocidade errada.
- Volume acima de 100% agora é ouvido na prévia, como na exportação.
- Dividir um trecho não causa mais um pequeno corte no som da prévia, e cortes de verdade não estalam mais.
- `npm run models` funciona em pastas com espaço no nome.

## [0.1.2] — 2026-12-22

### Corrigido
- **Travamento ao sair do editor:** trocar de tela enquanto um quadro era decodificado podia congelar a janela para sempre, principalmente em gravações com webcam.
- **Setas das seções:** abrem e fecham sempre (antes só o primeiro clique funcionava), e ligar uma seção como “Brilho” já mostra as opções dela.
- **Controles deslizantes:** não param mais no meio do arrasto, inclusive quando uma análise termina enquanto o controle está pressionado. Atalhos como Ctrl+Z e Espaço funcionam depois de mexer neles.
- **Cores com transparência** (sombra, brilho) não perdem mais a transparência ao trocar a cor.
- **Webcam:** o fundo “Remover” não deixa mais um disco preto; a imagem não sai mais cerca de 2 quadros atrasada; a prévia volta depois de cancelar uma gravação; câmera ocupada tem nova tentativa e mensagem clara; aviso se a câmera ou o microfone for desconectado.
- **Ajuste de sincronia da webcam e do microfone:** valores positivos agora atrasam, como diz o texto.
- **Perda da captura no meio da gravação:** o que já foi gravado é salvo. Antes o projeto era apagado. O atalho de cancelar também não apaga mais uma gravação que está sendo salva.
- **Cancelar na contagem regressiva** cancela de verdade.
- **Exportação:** o tamanho segue o formato do projeto ao abrir a tela, e a música começa no ponto certo ao exportar só um trecho.
- A prévia do editor abaixa a música quando há voz, como na exportação.

### Alterado
- **Sons de clique:** ficam Suave e Pop; os outros foram trocados por Mouse, Mouse silencioso e Trackpad, com botão “Ouvir”. Projetos antigos são convertidos ao abrir.
- O tamanho do efeito de clique aparece em porcentagem.

## [0.1.1] — 2026-12-21

### Adicionado
- **Salvar predefinição no editor:** botão “Salvar” no topo do painel do editor. Dá um nome e os ajustes atuais (fundo, cursor, cliques, zoom, webcam e áudio) ficam guardados para as próximas gravações; com o mesmo nome, pergunta se quer substituir. Ao lado, “Aplicar predefinição…” aplica qualquer uma ao projeto aberto (Ctrl+Z desfaz).
- **Só o mouse:** em Gravar, a opção “Gravar só o mouse” grava só o movimento e os cliques, sem capturar a tela. Na exportação, “Só o cursor (fundo transparente)” gera o cursor e os efeitos de clique em ProRes 4444 (.mov) ou WebM VP9, no tamanho e na posição da tela, para colocar por cima de uma gravação do OBS ou de outro programa. Também funciona em gravações normais.
- **FPS livre:** na gravação e na exportação dá para digitar o fps (1 a 240), além dos atalhos. A tela de gravação mostra a taxa do monitor e avisa, com números medidos, que acima de 60 fps a captura não pega todos os quadros novos.

### Documentação
- Fotos, banner e GIF do README trocados por uma gravação real feita com o Smoove (mouse e digitação de verdade, numa página de demonstração com dados fictícios). Dá para refazer com `SMOOVE_README_MEDIA=1 npx playwright test readme-media`.

## [0.1.0] — 2026-12-21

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
- **Ajustes → Diagnóstico:** testa cada encoder com 120 quadros reais e as duas capturas de tela e gera um único `.txt` anônimo (sistema, GPU e driver, versão do FFmpeg, comando exato, tempo, fps, mensagens do FFmpeg e motivo da falha em português), com botão para abrir a pasta.
- Build de teste `npm run dist:dev` ("Smoove Dev", portátil + zip, pasta de dados própria, log detalhado ligado).
- Modo de log detalhado (`SMOOVE_VERBOSE=1`): todos os comandos e mensagens do FFmpeg.
- `CaptureBackend`: a gravação não depende mais da implementação da captura, preparando o módulo nativo (Windows Graphics Capture).
- **Cursor "Fluido (estilo Apple)":** seta com todos os cantos arredondados, rastro de movimento (motion blur) e balanço de pêndulo ao parar. Vem como estilo pronto do cursor e como preset; cada efeito também tem seu próprio controle. A ponta do cursor não se mexe com o balanço, então os cliques continuam no lugar certo. Prévia e exportação desenham igual.
- **Atualizações (Ajustes → Atualizações):** verificar agora, ver as novidades, baixar e instalar a versão nova. O arquivo é conferido com a soma SHA-256 publicada na mesma versão antes de ser usado. Instalado: abre o instalador; portátil: salva a versão nova ao lado e reabre; .zip: salva o pacote novo.
- **Aviso de versão nova no app:** faixa no topo com Atualizar / Ver novidades / Depois e um indicador na barra de título. A busca roda ao abrir e a cada 6 horas e pode ser desligada.
- Estilos prontos do cursor: Clássico, Fluido (estilo Apple), Minimalista e Destaque.
- Release: `.zip`, código-fonte e `SHA256SUMS.txt` junto com o instalador e o portátil; notas em `docs/releases/`.

### Segurança e privacidade
- Nenhuma requisição de rede sai do app; a telemetria do MediaPipe é bloqueada.
- Câmera e microfone só são abertos quando o usuário escolhe um dispositivo.

### Alterado
- Privacidade: o app continua bloqueando toda conexão de rede, com uma exceção: a busca por atualizações no GitHub, que usa uma sessão de rede própria e só alcança o GitHub por HTTPS.
- Todas as opções do editor e da exportação agora explicam o que fazem: cada seção tem uma introdução, cada controle uma dica, e listas e botões de escolha descrevem a opção selecionada (ex.: Bordas Travar/Elástica/Livre, Tempo para ativar, controle de taxa, intervalo de keyframes).
- Encoders AMD e Intel aparecem como "não testado em hardware AMD/Intel" na exportação e nos Ajustes.
- Nomes dos arquivos: `Smoove-Setup-x.y.z.exe`, `Smoove-x.y.z-portatil.exe`, `Smoove-x.y.z-win-x64.zip`.
- README em português e inglês (`README.en.md`), com banner e botões de download.

### Corrigido
- Exportação parava em máquinas sem decodificação de vídeo por hardware (máquinas virtuais, alguns drivers): o Chromium dizia que a decodificação por hardware funcionava e falhava em seguida. Agora o app troca para decodificação por software sozinho. Encontrado pelo teste de exportação no GitHub.
