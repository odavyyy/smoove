<p align="center"><img src="resources/icon-256.png" width="96" alt=""></p>

<h1 align="center">Smoove</h1>

<p align="center">Gravação de tela com zoom inteligente, cursor fluido e câmera que acompanha você.<br>
Tudo roda no seu computador: sem conta, sem upload, sem telemetria.</p>

<p align="center"><a href="#english">English below</a></p>

![Editor](docs/screenshots/editor.png)

## O que faz

- **Grava** a tela inteira, uma janela ou uma região, com webcam, microfone e áudio do sistema. Com GPU NVIDIA, a captura vai direto da GPU para o encoder (Desktop Duplication → NVENC), sem passar pela CPU. Nas outras placas, o app usa o encoder que passar no teste ou a CPU (libx264).
- **Guarda o mouse separado do vídeo.** Cursor e cliques são registrados como dados, então dá para trocar o visual do cursor, suavizar o movimento e adicionar efeitos de clique depois, sem regravar.
- **Zoom automático** que segue o que você faz: por movimento, por clique ou por inatividade, cada modo com seus próprios ajustes. Também dá para colocar zooms manuais na linha do tempo.
- **Webcam inteligente:** bolha em vários formatos, fundo desfocado ou removido, rastreamento do rosto e zoom quando você fala. Tudo processado localmente com MediaPipe.
- **Detecção de voz local**, usada para o zoom ao falar e para abaixar a música quando há voz.
- **Editor não destrutivo:** dividir, aparar, reordenar, velocidade e rampas de velocidade, desfazer/refazer, quadro a quadro. A prévia usa o mesmo motor da exportação: o que você vê é o que sai.
- **Exporta** em H.264, HEVC, AV1, VP9, ProRes ou GIF. Cada encoder de hardware (NVIDIA, AMD, Intel) é testado de verdade antes de ser oferecido; se não funcionar, o app troca e explica por quê. Só o NVENC foi verificado numa GPU real até agora.
- **Recupera** gravações interrompidas por travamento.

| | |
|---|---|
| ![Início](docs/screenshots/home.png) | ![Gravar](docs/screenshots/record.png) |
| ![Exportar](docs/screenshots/export.png) | ![Ajustes](docs/screenshots/settings.png) |

## Estado do projeto

Versão **0.1.0**, testada em **uma máquina**: Windows 11, NVIDIA RTX 5060 Ti, um monitor 1080p em 100%. **Só funciona no Windows.** Escala de tela acima de 100%, vários monitores, GPUs AMD/Intel e áudio real do sistema ainda não foram testados. A lista completa está em [docs/LIMITATIONS.md](docs/LIMITATIONS.md).

## Baixar

Quando o repositório for publicado, as versões ficarão em [Releases](https://github.com/oDavyy/smoove/releases): o instalador (`Smoove-x.y.z-setup-x64.exe`) ou a versão portátil (`Smoove-x.y.z-portable.exe`). Os executáveis não são assinados, então o Windows SmartScreen avisa na primeira vez.

> Os links para github.com/oDavyy são provisórios: o repositório ainda não existe. Para trocá-los, veja [Mudar nome, desenvolvedor e links](docs/BUILDING.md#mudar-nome-desenvolvedor-e-links).

## Compilar

```powershell
git clone https://github.com/oDavyy/smoove.git
```
```powershell
cd smoove; npm install; npm run dev
```

Detalhes, testes e geração do instalador em [docs/BUILDING.md](docs/BUILDING.md).

## Documentação

- [Arquitetura](docs/ARCHITECTURE.md): processos, formato do projeto, sincronia, solver de câmera, o que roda na GPU de verdade
- [Análise do projeto de referência](docs/REFERENCE_ANALYSIS.md)
- [Plano e estado](docs/IMPLEMENTATION_PLAN.md)
- [Benchmarks](docs/BENCHMARKS.md)
- [Limitações e cobertura de testes](docs/LIMITATIONS.md)
- [Changelog](CHANGELOG.md)

## Licença e créditos

MIT, veja [LICENSE](LICENSE). Projeto derivado do [Mouse Studio](https://github.com/moego0/Mouse-Studio), de moego0 (MIT); o que foi reaproveitado e o que mudou está em [NOTICE.md](NOTICE.md). O instalador inclui o FFmpeg (GPL), executado como programa separado: veja [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Desenvolvido por [oDavyy](https://github.com/oDavyy).

---

## English

**Smoove** is a local-first screen recorder and editor for Windows. It records the screen, a window or a region together with webcam, microphone and system audio, and keeps mouse movement and clicks as data, so the cursor look, smoothing and click effects can be changed after recording.

- Automatic zoom driven by mouse motion, clicks or inactivity (each mode tunable), plus manual zoom keyframes with easing.
- Smart webcam: several bubble shapes, background blur or removal, face tracking and voice-driven zoom, all processed locally with MediaPipe. Voice activity detection is a local DSP algorithm.
- Non-destructive editor: split, trim, reorder, speed and speed ramps, undo/redo, frame stepping. The preview uses the export renderer, so it matches the output.
- With an NVIDIA GPU, capture goes straight from Desktop Duplication to NVENC without touching the CPU; other GPUs use whichever encoder passes the test, or libx264.
- Export to H.264, HEVC, AV1, VP9, ProRes or GIF. Hardware encoders (NVIDIA NVENC, AMD AMF, Intel Quick Sync) are test-encoded before being offered; the app falls back and explains why when one fails. Only NVENC has been verified on real hardware so far.
- Crash recovery for interrupted recordings. No network access at all: MediaPipe's own telemetry is blocked.

**Status:** version 0.1.0, tested on a single machine (Windows 11, RTX 5060 Ti, one 1080p display at 100% scaling). Windows only. HiDPI, multiple monitors, AMD/Intel encoders and real system-audio loopback are untested; see [docs/LIMITATIONS.md](docs/LIMITATIONS.md) (Portuguese).

**Build:** `npm install`, then `npm run dev`; `npm run dist` builds the NSIS installer and the portable executable. See [docs/BUILDING.md](docs/BUILDING.md).

**License:** MIT. Derived from [Mouse Studio](https://github.com/moego0/Mouse-Studio) by moego0 (MIT); see [NOTICE.md](NOTICE.md). Bundles FFmpeg (GPL) as a separate executable; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
