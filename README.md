<p align="left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/logo-light.svg" />
    <img alt="Cadence — Private Audio Transcription" src="docs/logo-light.svg" width="280" />
  </picture>
</p>

Transcribe audio locally and privately on **macOS (Apple Silicon & Intel)**, **Linux (CPU & NVIDIA CUDA)**, and **Windows (CPU & NVIDIA CUDA)**.

- **Apple Silicon Macs:** Automatically installs and runs **`mlx-audio`** with Metal GPU acceleration (default: [Cohere Transcribe 2 Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano), plus Cohere 2 8-bit, Whisper Large v3 Turbo, and Parakeet TDT).
- **Windows, Linux & Intel Macs:** Automatically installs and runs **`faster-whisper`** (CTranslate2 on NVIDIA CUDA when available, or optimized int8 CPU — default: `large-v3-turbo`, plus `small`, `medium`, and `distil-large-v3`).

![Cadence Transcript Workspace](docs/screenshot-workspace.png)

![Cadence New Transcription Studio](docs/screenshot-new-session.png)

## Quick Setup & Launch

The setup script detects your OS/hardware and installs **only** the engine needed for your machine:

### macOS & Linux
```sh
./setup.sh
./run.sh
```

### Windows (PowerShell)
```powershell
.\setup.ps1
.\run.ps1
```

This starts the local studio on [http://127.0.0.1:8420](http://127.0.0.1:8420) and opens it in your browser.

### Launcher Options
- `./run.sh --port 9000` (or `.\run.ps1 -Port 9000`) — custom port
- `./run.sh --model mlx-community/parakeet-tdt-0.6b-v2` (or `.\run.ps1 -Model small`) — override default model
- `./run.sh --build` (or `.\run.ps1 -Build`) — rebuild the frontend bundle before starting
- `./run.sh --no-open` (or `.\run.ps1 -NoOpen`) — start without opening a browser tab

## CLI Usage

From the repository root, transcribe the included sample audio:

```sh
uv run --locked transcription-tool
```

Or specify another file, language, or model:

```sh
uv run --locked transcription-tool path/to/recording.mp3 --language en --model small
```

Transcripts are saved under `outputs/`. If a transcript with the same name already exists, move or rename it before rerunning.

## Frontend Development

```sh
npm --prefix web run dev     # hot-reload dev server
npm --prefix web run build   # rebuild production bundle in web/dist/
```
