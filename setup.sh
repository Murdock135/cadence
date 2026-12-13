#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

OS="$(uname -s)"
ARCH="$(uname -m)"

echo "=== Cadence Transcription Studio Setup ==="

case "$OS" in
  Darwin)
    if [[ "$ARCH" == "arm64" ]]; then
      echo "Detected: macOS Apple Silicon ($ARCH)"
      echo "Engine:   Apple Silicon MLX (mlx-audio + Metal GPU)"
    else
      echo "Detected: macOS Intel ($ARCH)"
      echo "Engine:   faster-whisper (CTranslate2 CPU)"
    fi
    ;;
  Linux)
    if command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi >/dev/null 2>&1; then
      GPU_NAME="$(nvidia-smi --query-gpu=name --format=csv,noheader | head -n 1)"
      echo "Detected: Linux ($ARCH) + NVIDIA GPU ($GPU_NAME)"
      echo "Engine:   faster-whisper (CTranslate2 CUDA)"
    else
      echo "Detected: Linux ($ARCH)"
      echo "Engine:   faster-whisper (CTranslate2 CPU)"
    fi
    ;;
  *)
    echo "Detected: $OS ($ARCH)"
    echo "Engine:   faster-whisper (CTranslate2 CPU)"
    ;;
esac

echo ""

# 1. Verify uv
if ! command -v uv >/dev/null 2>&1; then
  echo "Error: 'uv' is required for Python environment setup." >&2
  echo "Install it with: curl -LsSf https://astral.sh/uv/install.sh | sh" >&2
  exit 1
fi

# 2. Sync only the dependencies for this OS/architecture (via PEP 508 markers)
echo "[1/2] Installing Python environment for this machine..."
uv sync --locked

# 3. Build frontend if needed
if [[ ! -f "$ROOT_DIR/web/dist/index.html" ]]; then
  if ! command -v npm >/dev/null 2>&1; then
    echo "Error: Node.js / npm is required to build the frontend bundle." >&2
    exit 1
  fi
  echo "[2/2] Building web frontend..."
  if [[ ! -d "$ROOT_DIR/web/node_modules" ]]; then
    npm --prefix "$ROOT_DIR/web" install
  fi
  npm --prefix "$ROOT_DIR/web" run build
else
  echo "[2/2] Web frontend bundle already built (web/dist/)."
fi

echo ""
echo "Setup complete! Start the studio with:"
echo "  ./run.sh"
