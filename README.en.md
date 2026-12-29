<p align="center">
  <img src="docs/banner.png" alt="Smoove: screen recording with automatic zoom, on your own PC" width="100%">
</p>

# Smoove

<p align="right">
  <a href="README.md"><img src="docs/botoes/idioma-portugues.svg" alt="Ler esta página em Português" width="190"></a>
</p>

<!-- botoes:inicio (gerado por scripts/botoes.mjs) -->
<p align="center">
  <a href="https://github.com/odavyyy/smoove/releases/download/v0.1.4/Smoove-Setup-0.1.4.exe"><img src="docs/botoes/download-main.svg" alt="Download the installer (v0.1.4)" width="330"></a>
  &nbsp;&nbsp;
  <a href="https://github.com/odavyyy/smoove/releases/download/v0.1.4/Smoove-0.1.4-portatil.exe"><img src="docs/botoes/download-portable.svg" alt="Download the portable version (v0.1.4)" width="330"></a>
</p>

<p align="center">
  Windows 10/11 64-bit (tested on 11 only) · not code-signed (<a href="#install">see how to install</a>) · the installer has not been tested · <a href="https://github.com/odavyyy/smoove/releases/download/v0.1.4/Smoove-0.1.4-win-x64.zip">.zip, 183 MB</a> · <a href="../../releases/latest">all versions</a>
</p>
<!-- botoes:fim -->

Smoove is a Windows app that records your screen, webcam and audio and turns them into a video with zoom that follows what you do, a smooth cursor and a webcam that tracks you. Mouse movement and clicks are recorded as data, separate from the video, so the cursor look, smoothing and click effects can be changed **after** recording.

Everything runs on your computer: no account, no upload, no telemetry.

<p align="center"><img src="docs/demo.gif" alt="A real recording made with Smoove: the zoom follows the mouse while a task is created on a task board" width="800"></p>
<p align="center"><sub>A real recording made with Smoove on the test PC, edited with the “Fluido (estilo Apple)” preset and exported as is. The mouse and typing are real; the task board is a demo page with made-up data (<a href="scripts/demo">scripts/demo</a>).</sub></p>

> **The app's interface is in Brazilian Portuguese only.**
>
> **Version 0.1.4, tested on a single computer** (Windows 11, RTX 5060 Ti, one 1080p display at 100% scaling). See what [has not been tested yet](docs/LIMITATIONS.md) (Portuguese).

## Features

- **Recording**
  - Full screen, window or region at any frame rate you type (1 to 240), with resolution scaling. Above 60 fps the capture does not get every new screen frame (see [limitations](docs/LIMITATIONS.md), Portuguese).
  - **Mouse only:** records just the movement and clicks, no screen capture (much lighter). Exports the cursor on a transparent background to lay over a recording from OBS or another app.
  - Pause/resume, countdown, configurable global hotkeys and a floating bar that never shows up in the video.
  - Webcam, microphone and system audio recorded alongside and synced on the app's clock, with manual fine-tuning.
  - With an NVIDIA GPU, frames go straight from the GPU to the encoder (Desktop Duplication → NVENC) without touching the CPU. Other GPUs use whichever encoder passes the test, or the CPU.
- **Cursor:** ready-made looks (Classic, **Fluid (Apple-inspired)**, Minimal, Spotlight) plus every setting on its own: 8 shapes or your own image, size, outline, shadow, glow, smoothing, motion tilt, **motion-blur trail**, **settle wobble** and hide-when-idle.
- **Clicks:** per-button effects (ripple, rings, orb, press, spotlight) and click sounds.
- **Automatic zoom**
  - Three independent modes: on motion, on click or on inactivity, each with its own settings.
  - Manual zoom keyframes on the timeline, with easing curves.
  - Preview and export use the same function, so the zoom comes out the same in both.
- **3D camera**
  - The recording becomes a plane in space and the camera changes angle at every zoom, with motion blur and depth of field.
  - Applied while editing: turn it on or off at any time, old recordings included.
- **Webcam**
  - Circle, squircle, rounded or rectangle bubble, with mirror, border, shadow and filters.
  - Blurred, solid or removed background.
  - Face tracking and zoom while you talk.
  - All processed locally with MediaPipe.
- **Local voice activity detection**, used for talk-zoom and for ducking the music under speech.
- **Editor**
  - **Automatic cuts:** finds the pauses where nobody speaks, the screen does not change and the mouse is still, and removes or speeds up all of them at once.
  - **Annotations:** text, arrow, box, highlight and hide (blur, pixelate or cover). Drag the webcam and annotations right on the preview.
  - **Vertical video that follows the cursor:** in 9:16 and other formats the recording can fill the whole frame.
  - Split, trim, remove and reorder.
  - Speed and speed ramps, undo/redo, frame stepping and timeline zoom.
  - Music track with volume, fades and loop.
  - Adjustable **preview quality**, or automatic for slower PCs, and a switch to use the video card or not.
- **Export**
  - H.264, HEVC, AV1, VP9, ProRes or GIF, with quality modes, an advanced panel, metadata and range.
  - **Cursor only, transparent background:** ProRes 4444 (.mov) or WebM VP9, at the recorded screen's size and position, no zoom or background.
  - Progress with fps, ETA, CPU, memory and GPU.
  - Every hardware encoder (NVIDIA, AMD, Intel) is test-encoded before being offered; if it fails, the app falls back and explains why.
  - **Only NVENC has been verified on real hardware.** AMD and Intel are labelled "not tested".
- **Diagnostics:** **Ajustes → Diagnóstico** tests every encoder and capture backend and writes a single `.txt` report with no user or computer name. Nothing is sent: you share the file if you want to.
- **Presets** (demo, tutorial, presentation, 4K, social…), with import/export.
- **Recovery:** if the app closes mid-recording, the take is recovered on next launch.
- **Updates:** **Ajustes → Atualizações** checks for and installs a new version, and the app tells you when one is out. The download is checked against the published SHA-256 before use.

## Screens

| Editor | Record |
|---|---|
| ![Editor with a real recording, automatic zoom and smooth cursor](docs/screenshots/editor.png) | ![Choosing the screen and devices](docs/screenshots/record.png) |
| **Export** | **Settings** |
| ![Finished export with fps, CPU and GPU](docs/screenshots/export.png) | ![Settings and encoder test](docs/screenshots/settings.png) |

## Requirements

- Windows 10 or 11, 64-bit. **Tested on Windows 11 Pro only.** There is no macOS or Linux version.
- GPU recording/export: an NVIDIA card with NVENC. **Tested on an RTX 5060 Ti only.** AMD and Intel are supported in code but untested; without a compatible GPU everything runs on the CPU.
- FFmpeg is bundled. Nothing else to install.

## Install

Use the buttons at the top or the [Releases](../../releases) page.

| File | What it is | Was the published file tested? |
|---|---|---|
| `Smoove-Setup-0.1.4.exe` | Installer, per user; you choose the folder. | **No** |
| `Smoove-0.1.4-portatil.exe` | Single file. Unpacks on every launch, so it opens a bit slower. | **Yes**: launched and checked for updates |
| `Smoove-0.1.4-win-x64.zip` | Extract anywhere and run `Smoove.exe`. | **Yes**: passed the packaged-app test (FFmpeg, models, mouse hook, blur export, updates) |

These are the files built by GitHub: their SHA-256 sums match, the `.zip` passed the automated packaged-app tests and the portable was launched and checked for updates. The installer has not been run.

The builds are **not code-signed**, so Windows SmartScreen may warn you ("More info", then "Run anyway"). Check the file against the release's `SHA256SUMS.txt` first:

```powershell
Get-FileHash .\Smoove-0.1.4-win-x64.zip -Algorithm SHA256
```

## Privacy

- No account, no upload, no telemetry. The app blocks every network connection, including the telemetry the MediaPipe library tries to send.
- **One exception: updates.** At startup and every 6 hours, Smoove asks `api.github.com/repos/odavyyy/smoove/releases/latest` for the latest version. Only the request goes out, identified as `Smoove/<version>`; none of your data. Downloading only happens when you click. Turn it off in **Ajustes → Atualizações → Avisar quando houver versão nova**.
- Camera and microphone are opened only when you pick a device.
- Recordings, voice/face analysis and logs stay on your computer.

## Build

```powershell
git clone https://github.com/odavyyy/smoove.git
```
```powershell
cd smoove; npm install; npm run dev
```

Tests, installers and the test build (`npm run dist:dev`, verbose logging) are in [docs/BUILDING.md](docs/BUILDING.md) (Portuguese).

## License and credits

MIT, see [LICENSE](LICENSE). Derived from [Mouse Studio](https://github.com/moego0/Mouse-Studio) by moego0 (MIT); what was reused and what changed is in [NOTICE.md](NOTICE.md). Bundles FFmpeg (GPL) as a separate executable; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Made by [oDavyy](https://github.com/odavyyy).
