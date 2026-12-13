#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-8420}"
MODEL="${MODEL_ID:-}"
OPEN_BROWSER=true
FORCE_BUILD=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --port|-p)
      PORT="$2"
      shift 2
      ;;
    --host)
      HOST="$2"
      shift 2
      ;;
    --model|-m)
      MODEL="$2"
      shift 2
      ;;
    --build|-b)
      FORCE_BUILD=true
      shift
      ;;
    --no-open)
      OPEN_BROWSER=false
      shift
      ;;
    --help|-h)
      cat <<EOF
Usage: ./run.sh [options]

Start the local Cadence Transcription Studio web app.

Options:
  -p, --port PORT    Port to bind (default: 8420, or \$PORT)
      --host HOST    Host to bind (default: 127.0.0.1, or \$HOST)
  -m, --model MODEL  Default Hugging Face model ID or local path (or \$MODEL_ID)
  -b, --build        Rebuild the frontend bundle before starting
      --no-open      Do not automatically open the browser
  -h, --help         Show this help message
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $1 (use --help for usage)" >&2
      exit 1
      ;;
  esac
done

# Run OS-aware setup automatically if .venv hasn't been created yet
if [[ ! -d "$ROOT_DIR/.venv" ]]; then
  "$ROOT_DIR/setup.sh"
fi

# Build frontend if missing or explicitly requested
if [[ "$FORCE_BUILD" == true || ! -f "$ROOT_DIR/web/dist/index.html" ]]; then
  echo "Building frontend bundle..."
  if [[ ! -d "$ROOT_DIR/web/node_modules" ]]; then
    npm --prefix "$ROOT_DIR/web" install
  fi
  npm --prefix "$ROOT_DIR/web" run build
fi

URL="http://${HOST}:${PORT}"

# If an existing process is already listening on PORT, handle it cleanly
if command -v lsof >/dev/null 2>&1; then
  EXISTING_PIDS="$(lsof -tiTCP:"$PORT" -sTCP:LISTEN 2>/dev/null || true)"
  if [[ -n "$EXISTING_PIDS" ]]; then
    for pid in $EXISTING_PIDS; do
      CMD_LINE="$(ps -p "$pid" -o command= 2>/dev/null || true)"
      if [[ "$CMD_LINE" == *"transcription_tool.server"* ]]; then
        echo "Stopping previous Transcription Studio instance (PID $pid) on port $PORT..."
        kill "$pid" 2>/dev/null || true
      else
        echo "Error: port $PORT is already in use by PID $pid ($CMD_LINE)." >&2
        echo "Run with a different port, e.g.: ./run.sh --port 8421" >&2
        exit 1
      fi
    done
    sleep 0.4
  fi
fi

SERVER_ARGS=(--host "$HOST" --port "$PORT" --reload)
if [[ -n "$MODEL" ]]; then
  SERVER_ARGS+=(--model "$MODEL")
fi
if [[ "$OPEN_BROWSER" == true ]]; then
  SERVER_ARGS+=(--open)
fi

if command -v uv >/dev/null 2>&1; then
  exec uv run --locked python -m transcription_tool.server "${SERVER_ARGS[@]}"
elif [[ -x "$ROOT_DIR/.venv/bin/python" ]]; then
  exec "$ROOT_DIR/.venv/bin/python" -m transcription_tool.server "${SERVER_ARGS[@]}"
else
  echo "Error: neither 'uv' nor '.venv/bin/python' was found. Run ./setup.sh first." >&2
  exit 1
fi
