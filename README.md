<p align="center">
  <img src="docs/banner.pt-BR.png" alt="Smoove: gravação de tela com zoom automático, no seu próprio PC" width="100%">
</p>

# Smoove

<p align="right">
  <a href="README.en.md"><img src="docs/botoes/idioma-english.svg" alt="Read this page in English" width="190"></a>
</p>

<!-- botoes:inicio (gerado por scripts/botoes.mjs) -->
<p align="center">
  <a href="https://github.com/odavyyy/smoove/releases/download/v0.1.4/Smoove-Setup-0.1.4.exe"><img src="docs/botoes/baixar-principal.svg" alt="Baixar o instalador (v0.1.4)" width="330"></a>
  &nbsp;&nbsp;
  <a href="https://github.com/odavyyy/smoove/releases/download/v0.1.4/Smoove-0.1.4-portatil.exe"><img src="docs/botoes/baixar-secundario.svg" alt="Baixar a versão portátil (v0.1.4)" width="330"></a>
</p>

<p align="center">
  Windows 10/11 64 bits (testado só no 11) · sem assinatura digital (<a href="#instalação">veja como instalar</a>) · o instalador ainda não foi testado · <a href="https://github.com/odavyyy/smoove/releases/download/v0.1.4/Smoove-0.1.4-win-x64.zip">.zip, 183 MB</a> · <a href="../../releases/latest">todas as versões</a>
</p>
<!-- botoes:fim -->

<p align="center"><strong>Site com prévia para mexer: <a href="https://odavyyy.github.io/smoove/">odavyyy.github.io/smoove</a></strong></p>

O Smoove é um app para Windows que grava a tela, a webcam e o áudio e transforma isso num vídeo com zoom que segue o que você faz, cursor fluido e webcam que acompanha você. O movimento do mouse e os cliques são gravados como dados, separados do vídeo, então dá para mudar o visual do cursor, a suavização e os efeitos de clique **depois**, sem gravar de novo.

Tudo roda no seu computador: sem conta, sem upload, sem telemetria.

<p align="center"><img src="docs/demo.gif" alt="Gravação real feita com o Smoove: o zoom acompanha o mouse enquanto uma tarefa é criada num quadro de tarefas" width="800"></p>
<p align="center"><sub>Gravação real feita com o Smoove neste PC, editada com a predefinição “Fluido (estilo Apple)” e exportada sem retoques. O mouse e a digitação são de verdade; o quadro de tarefas é uma página de demonstração com dados fictícios (<a href="scripts/demo">scripts/demo</a>).</sub></p>

> **A interface do app é em português.**
>
> **Versão 0.1.4, testada em um único computador** (Windows 11, RTX 5060 Ti, um monitor 1080p com escala de 100%). Veja o que [ainda não foi testado](docs/LIMITATIONS.md).

## Funcionalidades

- **Gravação**
  - Tela inteira, janela ou região, no fps que você digitar (1 a 240) e com escala de resolução. Acima de 60 fps a captura não pega todos os quadros novos da tela (veja [limitações](docs/LIMITATIONS.md)).
  - **Só o mouse:** grava só o movimento e os cliques, sem capturar a tela (bem mais leve). Exporta o cursor com fundo transparente para colocar por cima de uma gravação do OBS ou de outro programa.
  - Pausar e continuar, contagem regressiva, atalhos globais configuráveis e uma barra flutuante que não aparece no vídeo.
  - Webcam, microfone e áudio do sistema gravados junto e sincronizados pelo relógio do app, com ajuste fino manual.
  - Com placa NVIDIA, a imagem vai direto da GPU para o encoder (Desktop Duplication → NVENC), sem passar pela CPU. Nas outras placas, o app usa o encoder que passar no teste ou a CPU.
- **Cursor:** estilos prontos (Clássico, **Fluido (estilo Apple)**, Minimalista, Destaque) e cada ajuste separado: 8 formas ou uma imagem sua, tamanho, contorno, sombra, brilho, suavização, inclinação no movimento, **rastro de movimento (motion blur)**, **balanço ao parar** e ocultar quando parado.
- **Cliques:** efeitos por botão (onda, ondas, esfera, pressão, holofote) e sons de clique.
- **Zoom automático**
  - Três modos independentes: por movimento, por clique ou por inatividade, cada um com seus ajustes.
  - Zooms manuais na linha do tempo, com curvas de easing.
  - A prévia e o vídeo final usam a mesma função, então o zoom sai igual nos dois.
- **Câmera 3D**
  - A gravação vira um plano no espaço, e a câmera muda de ângulo a cada zoom, com rastro de movimento e desfoque de profundidade.
  - Feita na edição: liga e desliga quando quiser, inclusive em gravações antigas.
- **Webcam**
  - Bolha em círculo, squircle, arredondada ou retângulo, com espelho, borda, sombra e filtros.
  - Fundo desfocado, colorido ou removido.
  - Rastreamento do rosto e zoom quando você fala.
  - Tudo processado no seu PC com MediaPipe.
- **Detecção de voz local**, usada para o zoom ao falar e para abaixar a música quando há voz.
- **Editor**
  - **Cortes automáticos:** acha as pausas em que ninguém fala, a tela não muda e o mouse não se mexe, e remove ou acelera todas de uma vez.
  - **Anotações:** texto, seta, caixa, destaque e ocultar (desfocar, pixelar ou tapar). A webcam e as anotações são arrastadas direto na prévia.
  - **Vertical que segue o cursor:** em 9:16 e outros formatos, a gravação pode encher o vídeo inteiro.
  - Dividir, aparar, remover e reordenar trechos.
  - Velocidade e rampas de velocidade, desfazer/refazer, quadro a quadro, formas de onda e zoom da linha do tempo.
  - Trilha de música com volume, fades e repetição.
  - **Qualidade da prévia** ajustável, ou automática para PCs mais fracos, e opção de usar ou não a placa de vídeo.
- **Exportação**
  - H.264, HEVC, AV1, VP9, ProRes ou GIF, com modos de qualidade, painel avançado, metadados e trecho.
  - **Só o cursor, com fundo transparente:** ProRes 4444 (.mov) ou WebM VP9, no tamanho e na posição da tela gravada, sem zoom nem fundo.
  - Progresso com fps, tempo restante, CPU, memória e GPU.
  - Cada encoder de hardware (NVIDIA, AMD, Intel) é testado com uma codificação real antes de ser oferecido; se falhar, o app troca e explica por quê.
  - **Só o NVENC foi verificado numa placa real.** AMD e Intel aparecem marcados como "não testado".
- **Diagnóstico:** em **Ajustes → Diagnóstico**, um botão testa todos os encoders e a captura e gera um único `.txt` com o resultado, sem nome de usuário nem do computador. Nada é enviado: você manda o arquivo se quiser.
- **Predefinições** (demo, tutorial, apresentação, 4K, redes sociais…), com importar e exportar.
- **Recuperação:** se o app fechar no meio de uma gravação, ela é recuperada na próxima abertura.
- **Atualizações:** em **Ajustes → Atualizações**, verificar e instalar a versão nova; o app avisa quando sai uma. O arquivo baixado é conferido com a soma SHA-256 publicada antes de ser usado.

## Telas

| Editor | Gravar |
|---|---|
| ![Editor com uma gravação real, zoom automático e cursor fluido](docs/screenshots/editor.png) | ![Escolha da tela e dos dispositivos](docs/screenshots/record.png) |
| **Exportar** | **Ajustes** |
| ![Exportação concluída com fps, CPU e GPU](docs/screenshots/export.png) | ![Ajustes e teste de encoders](docs/screenshots/settings.png) |

## Requisitos

- Windows 10 ou 11, 64 bits. **Testado só no Windows 11 Pro.** Não há versão para macOS nem Linux.
- Para gravar e exportar pela GPU: placa NVIDIA com NVENC. **Testado só numa RTX 5060 Ti.** Placas AMD e Intel têm suporte no código, mas não foram testadas; sem GPU compatível, tudo roda na CPU.
- O FFmpeg já vem junto. Não é preciso instalar nada além do app.

## Instalação

Use os botões no topo ou a página de [Releases](../../releases).

| Arquivo | O que é | O arquivo publicado foi testado? |
|---|---|---|
| `Smoove-Setup-0.1.4.exe` | Instalador (por usuário; você escolhe a pasta). | **Não** |
| `Smoove-0.1.4-portatil.exe` | Arquivo único. Descompacta a cada abertura, por isso abre um pouco mais devagar. | **Sim**: abriu e buscou atualizações |
| `Smoove-0.1.4-win-x64.zip` | Extraia onde quiser e abra o `Smoove.exe`. | **Sim**: passou no teste do app empacotado (FFmpeg, modelos, mouse, exportação com desfoque, atualizações) |

Os arquivos acima são os gerados pelo GitHub: as somas SHA-256 conferem, o `.zip` passou nos testes automatizados do app empacotado e o portátil foi aberto e buscou atualizações. O instalador não foi executado.

Os executáveis **não têm assinatura digital**, então o SmartScreen do Windows pode avisar ("Mais informações" e depois "Executar assim mesmo"). Antes disso, confira o arquivo com o `SHA256SUMS.txt` da release:

```powershell
Get-FileHash .\Smoove-0.1.4-win-x64.zip -Algorithm SHA256
```

## Privacidade

- Sem conta, sem upload, sem telemetria. O app bloqueia qualquer conexão de rede, inclusive a telemetria que a biblioteca do MediaPipe tenta enviar.
- **Única exceção: atualizações.** Ao abrir e a cada 6 horas, o Smoove consulta a última versão em `api.github.com/repos/odavyyy/smoove/releases/latest`. Vai só o pedido, com `Smoove/<versão>` como identificação; nenhum dado seu. O download só acontece quando você clica. Desligue em **Ajustes → Atualizações → Avisar quando houver versão nova**.
- Câmera e microfone só são abertos quando você escolhe um dispositivo.
- Gravações, análises de voz e de rosto e os logs ficam no seu computador.

## Compilar

```powershell
git clone https://github.com/odavyyy/smoove.git
```
```powershell
cd smoove; npm install; npm run dev
```

Testes, instalador e build de teste (`npm run dist:dev`, com log detalhado) em [docs/BUILDING.md](docs/BUILDING.md).

## Documentação

- [Arquitetura](docs/ARCHITECTURE.md): processos, sincronia, solver de câmera, o que roda na GPU de verdade, decisão de stack
- [Limitações e o que foi testado](docs/LIMITATIONS.md)
- [Benchmarks](docs/BENCHMARKS.md)
- [Análise do projeto de referência](docs/REFERENCE_ANALYSIS.md)
- [Plano e estado](docs/IMPLEMENTATION_PLAN.md)
- [Changelog](CHANGELOG.md)

## Licença e créditos

MIT, veja [LICENSE](LICENSE). Projeto derivado do [Mouse Studio](https://github.com/moego0/Mouse-Studio), de moego0 (MIT); o que foi reaproveitado e o que mudou está em [NOTICE.md](NOTICE.md). O app inclui o FFmpeg (GPL), executado como programa separado: veja [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Desenvolvido por [oDavyy](https://github.com/odavyyy).
