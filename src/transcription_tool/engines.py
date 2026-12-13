"""Cross-platform local speech-to-text engine abstraction.

Automatically selects:
- Apple Silicon MLX (`mlx-audio`) on macOS arm64 when Metal is available.
- `faster-whisper` (CTranslate2 on NVIDIA CUDA or multi-threaded CPU) on
  Windows, Linux, Intel Macs, or headless/non-Metal environments.
"""

from __future__ import annotations

import contextlib
import gc
import inspect
import io
import os
import platform
import re
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

DEFAULT_MLX_MODEL = "CohereLabs/cohere-transcribe-2.0-nano"
DEFAULT_CROSS_PLATFORM_MODEL = "large-v3-turbo"

MLX_MODEL_PRESETS: list[dict[str, Any]] = [
    {
        "id": "CohereLabs/cohere-transcribe-2.0-nano",
        "name": "Cohere Transcribe 2 Nano",
        "subtitle": "Balanced",
        "size": "~900 MB",
        "description": "Quick, reliable transcription for everyday meetings, lectures, and voice notes.",
        "supportsTranscriptMode": True,
        "supportsWordTimestamps": True,
        "languageScope": "14 languages",
        "backend": "mlx",
        "recommended": True,
    },
    {
        "id": "mlx-community/cohere-transcribe-2.0-8bit",
        "name": "Cohere Transcribe 2",
        "subtitle": "Highest accuracy",
        "size": "~2.6 GB",
        "description": "Most accurate option for nuanced discussions, accents, and technical topics.",
        "supportsTranscriptMode": True,
        "supportsWordTimestamps": True,
        "languageScope": "14 languages",
        "backend": "mlx",
        "recommended": False,
    },
    {
        "id": "mlx-community/whisper-large-v3-turbo",
        "name": "Whisper Large v3 Turbo",
        "subtitle": "99+ languages",
        "size": "~1.6 GB",
        "description": "Best choice for recordings in less common languages or multilingual conversations.",
        "supportsTranscriptMode": False,
        "supportsWordTimestamps": True,
        "languageScope": "99+ languages",
        "backend": "mlx",
        "recommended": False,
    },
    {
        "id": "mlx-community/parakeet-tdt-0.6b-v2",
        "name": "Parakeet TDT",
        "subtitle": "Fastest English",
        "size": "~1.2 GB",
        "description": "Ultra-fast transcription built specifically for clear English recordings.",
        "supportsTranscriptMode": False,
        "supportsWordTimestamps": True,
        "languageScope": "English",
        "backend": "mlx",
        "recommended": False,
    },
]

FASTER_WHISPER_PRESETS: list[dict[str, Any]] = [
    {
        "id": "large-v3-turbo",
        "name": "Whisper Large v3 Turbo",
        "subtitle": "Balanced",
        "size": "~1.6 GB",
        "description": "Great balance of speed and accuracy across 99+ languages.",
        "supportsTranscriptMode": False,
        "supportsWordTimestamps": True,
        "languageScope": "99+ languages",
        "backend": "faster-whisper",
        "recommended": True,
    },
    {
        "id": "small",
        "name": "Whisper Small",
        "subtitle": "Fast & lightweight",
        "size": "~480 MB",
        "description": "Compact and snappy — ideal for quick notes on everyday laptops.",
        "supportsTranscriptMode": False,
        "supportsWordTimestamps": True,
        "languageScope": "99+ languages",
        "backend": "faster-whisper",
        "recommended": False,
    },
    {
        "id": "medium",
        "name": "Whisper Medium",
        "subtitle": "High accuracy",
        "size": "~1.5 GB",
        "description": "Extra precision for longer interviews, meetings, and lectures.",
        "supportsTranscriptMode": False,
        "supportsWordTimestamps": True,
        "languageScope": "99+ languages",
        "backend": "faster-whisper",
        "recommended": False,
    },
    {
        "id": "distil-large-v3",
        "name": "Distil-Whisper Large v3",
        "subtitle": "Fastest English",
        "size": "~1.5 GB",
        "description": "High-speed transcription tuned specifically for English audio.",
        "supportsTranscriptMode": False,
        "supportsWordTimestamps": True,
        "languageScope": "English",
        "backend": "faster-whisper",
        "recommended": False,
    },
]


@dataclass(frozen=True)
class RuntimeInfo:
    backend: str  # "mlx" | "faster-whisper" | "unavailable"
    device: str   # "metal" | "cuda" | "cpu" | "none"
    label: str    # e.g. "Apple Silicon · MLX", "NVIDIA CUDA · faster-whisper", "CPU · faster-whisper"
    platform_name: str
    default_model: str


def detect_runtime() -> RuntimeInfo:
    """Detect the best local transcription engine available on this machine."""
    sys_name = platform.system()
    arch = platform.machine().lower()
    plat = f"{sys_name} ({arch})"

    # 1. Prefer Apple Silicon MLX when on macOS arm64 and mlx_audio is installed
    if sys_name == "Darwin" and arch in ("arm64", "aarch64"):
        try:
            import importlib.util

            if importlib.util.find_spec("mlx_audio") is not None:
                return RuntimeInfo(
                    backend="mlx",
                    device="metal",
                    label="Apple Silicon · MLX",
                    platform_name=plat,
                    default_model=DEFAULT_MLX_MODEL,
                )
        except Exception:
            pass

    # 2. Fall back to faster-whisper (works on Windows, Linux, Intel Mac, and Apple Silicon CPU)
    try:
        import importlib.util

        if importlib.util.find_spec("faster_whisper") is not None:
            device = "cpu"
            label = "CPU · faster-whisper"
            try:
                import ctranslate2

                if ctranslate2.get_cuda_device_count() > 0:
                    device = "cuda"
                    label = "NVIDIA CUDA · faster-whisper"
            except Exception:
                pass
            return RuntimeInfo(
                backend="faster-whisper",
                device=device,
                label=label,
                platform_name=plat,
                default_model=DEFAULT_CROSS_PLATFORM_MODEL,
            )
    except Exception:
        pass

    return RuntimeInfo(
        backend="unavailable",
        device="none",
        label="No local STT engine installed",
        platform_name=plat,
        default_model=DEFAULT_CROSS_PLATFORM_MODEL,
    )


def _is_model_cached(model_id: str, backend: str) -> bool:
    local_path = Path(model_id).expanduser()
    if local_path.exists():
        return True

    hf_home = Path(
        os.environ.get("HF_HUB_CACHE")
        or Path(os.environ.get("HF_HOME", Path.home() / ".cache" / "huggingface")) / "hub"
    )

    candidates = [model_id]
    if backend == "faster-whisper" and "/" not in model_id:
        candidates.extend(
            [
                f"Systran/faster-whisper-{model_id}",
                f"Systran/faster-distil-whisper-{model_id.removeprefix('distil-')}",
                f"mobiuslabsgmbh/faster-whisper-{model_id}",
            ]
        )

    for repo_id in candidates:
        repo_dir = hf_home / f"models--{repo_id.replace('/', '--')}" / "snapshots"
        try:
            if repo_dir.is_dir() and any(repo_dir.iterdir()):
                return True
        except OSError:
            continue
    return False


def get_presets_for_runtime(runtime: RuntimeInfo) -> list[dict[str, Any]]:
    raw = MLX_MODEL_PRESETS if runtime.backend == "mlx" else FASTER_WHISPER_PRESETS
    return [
        {**preset, "cached": _is_model_cached(preset["id"], runtime.backend)}
        for preset in raw
    ]


def _normalize_mlx_segments(result: Any) -> list[dict[str, Any]]:
    raw_segments = getattr(result, "segments", None)
    if isinstance(raw_segments, list) and raw_segments:
        normalized: list[dict[str, Any]] = []
        for seg in raw_segments:
            if isinstance(seg, dict):
                normalized.append(seg)
            else:
                normalized.append(
                    {
                        "start": float(getattr(seg, "start", 0.0)),
                        "end": float(getattr(seg, "end", 0.0)),
                        "text": str(getattr(seg, "text", "")).strip(),
                    }
                )
        return normalized

    raw_sentences = getattr(result, "sentences", None)
    if isinstance(raw_sentences, list) and raw_sentences:
        normalized = []
        for sent in raw_sentences:
            entry: dict[str, Any] = {
                "start": float(getattr(sent, "start", 0.0)),
                "end": float(getattr(sent, "end", 0.0)),
                "text": str(getattr(sent, "text", "")).strip(),
            }
            tokens = getattr(sent, "tokens", None)
            if isinstance(tokens, list) and tokens:
                words = []
                for tok in tokens:
                    w_text = str(getattr(tok, "text", "")).strip()
                    if w_text:
                        words.append(
                            {
                                "word": w_text,
                                "start": float(getattr(tok, "start", entry["start"])),
                                "end": float(getattr(tok, "end", entry["end"])),
                            }
                        )
                if words:
                    entry["words"] = words
            normalized.append(entry)
        return normalized

    return []


_WHISPER_TS_PREFIX = re.compile(
    r"^\[(?:\d{2}:)?\d{2}:\d{2}\.\d{3}\s*-->\s*(?:(\d{2}):)?(\d{2}):(\d{2})\.\d{3}\]\s*"
)


def _probe_audio_duration(audio_path: Path) -> float | None:
    """Fast, best-effort audio duration probe in seconds."""
    try:
        import miniaudio

        info = miniaudio.get_file_info(str(audio_path))
        if info and info.duration and info.duration > 0:
            return float(info.duration)
    except Exception:
        pass
    return None


class _ChunkCaptureStream(io.TextIOBase):
    """Captures stdout lines emitted by verbose=True during MLX generation."""

    def __init__(
        self,
        on_line: Callable[[str], None],
        passthrough: Any = None,
    ) -> None:
        self._on_line = on_line
        self._passthrough = passthrough
        self._buf = ""

    def write(self, s: str) -> int:
        if not s:
            return 0
        self._buf += s
        while "\n" in self._buf:
            line, self._buf = self._buf.split("\n", 1)
            cleaned = line.strip()
            if cleaned:
                self._on_line(cleaned)
        return len(s)

    def flush(self) -> None:
        if self._buf.strip():
            self._on_line(self._buf.strip())
            self._buf = ""


class TranscriptionEngine:
    """Unified loader + runner supporting both mlx-audio and faster-whisper."""

    def __init__(self, runtime: RuntimeInfo) -> None:
        self.runtime = runtime
        self._model: Any = None
        self._loaded_model_id: str | None = None

    @property
    def loaded_model_id(self) -> str | None:
        return self._loaded_model_id

    def unload(self) -> None:
        if self._model is None:
            return
        self._model = None
        self._loaded_model_id = None
        gc.collect()
        if self.runtime.backend == "mlx":
            try:
                import mlx.core as mx

                if hasattr(mx, "clear_cache"):
                    mx.clear_cache()
                elif hasattr(mx, "metal") and hasattr(mx.metal, "clear_cache"):
                    mx.metal.clear_cache()
            except Exception:
                pass

    def load(self, model_id: str) -> Any:
        if self._model is not None and self._loaded_model_id == model_id:
            return self._model

        self.unload()

        if self.runtime.backend == "mlx":
            from mlx_audio.stt import load as mlx_load

            self._model = mlx_load(model_id)
            self._loaded_model_id = model_id
            return self._model

        if self.runtime.backend == "faster-whisper":
            from faster_whisper import WhisperModel

            compute_type = "float16" if self.runtime.device == "cuda" else "int8"
            self._model = WhisperModel(
                model_id,
                device=self.runtime.device,
                compute_type=compute_type,
            )
            self._loaded_model_id = model_id
            return self._model

        raise RuntimeError(
            "No transcription engine is installed. Run `uv sync` to install "
            "mlx-audio (Apple Silicon) or faster-whisper (Windows/Linux/Intel Mac)."
        )

    def transcribe(
        self,
        audio_path: Path,
        *,
        model_id: str,
        language: str = "auto",
        transcript_mode: str = "clean",
        word_timestamps: bool = True,
        on_chunk: Callable[[str, float | None], None] | None = None,
    ) -> dict[str, Any]:
        model = self.load(model_id)
        started = time.perf_counter()
        total_duration = _probe_audio_duration(audio_path)

        if self.runtime.backend == "mlx":
            sig = inspect.signature(model.generate)
            params = sig.parameters
            gen_kwargs: dict[str, Any] = {}

            if "language" in params:
                if "transcript_mode" in params:
                    gen_kwargs["language"] = language
                else:
                    gen_kwargs["language"] = None if language == "auto" else language

            if "transcript_mode" in params:
                gen_kwargs["transcript_mode"] = transcript_mode

            if "word_timestamps" in params:
                gen_kwargs["word_timestamps"] = word_timestamps

            use_live_capture = on_chunk is not None and "verbose" in params
            if use_live_capture:
                gen_kwargs["verbose"] = True
                chunk_idx = 0

                def _handle_line(raw_line: str) -> None:
                    nonlocal chunk_idx
                    # Ignore tqdm / status noise lines
                    if (
                        raw_line.startswith("Fetching ")
                        or raw_line.startswith("Downloading ")
                        or raw_line.startswith("Detected language:")
                    ):
                        return
                    progress: float | None = None
                    text_line = raw_line
                    m = _WHISPER_TS_PREFIX.match(raw_line)
                    if m:
                        hours = int(m.group(1) or 0)
                        mins = int(m.group(2))
                        secs = int(m.group(3))
                        end_sec = hours * 3600 + mins * 60 + secs
                        text_line = raw_line[m.end() :].strip()
                        if total_duration and total_duration > 0:
                            progress = min(0.95, max(0.05, end_sec / total_duration))
                    else:
                        chunk_idx += 1
                        if total_duration and total_duration > 0:
                            # Cohere Transcribe 2 uses ~35s chunks
                            progress = min(
                                0.95, max(0.08, (chunk_idx * 35.0) / total_duration)
                            )
                    if text_line and on_chunk is not None:
                        on_chunk(text_line, progress)

                capture = _ChunkCaptureStream(_handle_line, passthrough=sys.stdout)
                with contextlib.redirect_stdout(capture):
                    result = model.generate(str(audio_path), **gen_kwargs)
                capture.flush()
            else:
                result = model.generate(str(audio_path), **gen_kwargs)

            elapsed = round(time.perf_counter() - started, 2)
            text = (getattr(result, "text", None) or "").strip()
            segments = _normalize_mlx_segments(result)
            duration = (
                max((float(s.get("end", 0.0)) for s in segments), default=None)
                if segments
                else total_duration
            )
            return {
                "text": text,
                "segments": segments,
                "duration": duration,
                "elapsedSeconds": elapsed,
            }

        if self.runtime.backend == "faster-whisper":
            fw_lang = None if language == "auto" else language
            seg_iter, info = model.transcribe(
                str(audio_path),
                language=fw_lang,
                word_timestamps=word_timestamps,
                vad_filter=True,
            )
            info_duration = float(getattr(info, "duration", 0.0)) or total_duration
            segments: list[dict[str, Any]] = []
            text_parts: list[str] = []
            for seg in seg_iter:
                seg_text = (seg.text or "").strip()
                if not seg_text:
                    continue
                text_parts.append(seg_text)
                if on_chunk is not None:
                    prog = (
                        min(0.95, max(0.05, float(seg.end) / info_duration))
                        if info_duration and info_duration > 0
                        else None
                    )
                    on_chunk(seg_text, prog)
                entry: dict[str, Any] = {
                    "start": round(float(seg.start), 3),
                    "end": round(float(seg.end), 3),
                    "text": seg_text,
                }
                if word_timestamps and getattr(seg, "words", None):
                    entry["words"] = [
                        {
                            "word": w.word.strip(),
                            "start": round(float(w.start), 3),
                            "end": round(float(w.end), 3),
                        }
                        for w in seg.words
                        if w.word and w.word.strip()
                    ]
                segments.append(entry)

            elapsed = round(time.perf_counter() - started, 2)
            duration = info_duration or (
                max((float(s["end"]) for s in segments), default=None)
                if segments
                else None
            )
            return {
                "text": " ".join(text_parts).strip(),
                "segments": segments,
                "duration": duration,
                "elapsedSeconds": elapsed,
            }

        raise RuntimeError(f"Unsupported backend: {self.runtime.backend}")
