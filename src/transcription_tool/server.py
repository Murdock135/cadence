"""Local web server and REST/SSE API for the Cohere Transcribe 2 MLX studio."""

from __future__ import annotations

import argparse
import json
import mimetypes
import os
import platform
import queue
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse
import uuid
import webbrowser
from dataclasses import dataclass, field
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from . import OUTPUT_DIR
from .engines import (
    TranscriptionEngine,
    detect_runtime,
    get_presets_for_runtime,
)

AUDIO_DIR = Path("audio_files")
WEB_DIST_DIR = Path(__file__).resolve().parents[2] / "web" / "dist"

SUPPORTED_AUDIO_EXTENSIONS = {
    ".mp3",
    ".wav",
    ".m4a",
    ".flac",
    ".ogg",
    ".webm",
    ".aac",
    ".mp4",
    ".opus",
}

SUPPORTED_LANGUAGES = [
    {"code": "auto", "label": "Auto-detect"},
    {"code": "en", "label": "English"},
    {"code": "es", "label": "Spanish"},
    {"code": "fr", "label": "French"},
    {"code": "de", "label": "German"},
    {"code": "ar", "label": "Arabic"},
    {"code": "zh", "label": "Chinese"},
    {"code": "ja", "label": "Japanese"},
    {"code": "ko", "label": "Korean"},
    {"code": "it", "label": "Italian"},
    {"code": "pt", "label": "Portuguese"},
    {"code": "nl", "label": "Dutch"},
    {"code": "pl", "label": "Polish"},
    {"code": "el", "label": "Greek"},
    {"code": "vi", "label": "Vietnamese"},
]

LANGUAGE_CODES = {item["code"] for item in SUPPORTED_LANGUAGES}


def _safe_stem(name: str) -> str:
    stem = Path(name).stem.strip()
    stem = re.sub(r"[^\w\-. ]+", "_", stem)
    stem = re.sub(r"\s+", "_", stem).strip("._")
    return stem or f"recording_{int(time.time())}"


def _format_srt_time(seconds: float) -> str:
    ms = max(0, int(round(seconds * 1000)))
    hours, rem = divmod(ms, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    secs, millis = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{millis:03d}"


def _format_vtt_time(seconds: float) -> str:
    ms = max(0, int(round(seconds * 1000)))
    hours, rem = divmod(ms, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    secs, millis = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d}.{millis:03d}"


def _pick_native_folder(initial_dir: str = "") -> str | None:
    """Open the OS-native folder chooser dialog and return the chosen path (or None if cancelled)."""
    sys_name = platform.system()
    start_path: Path | None = None
    if initial_dir.strip():
        cand = Path(initial_dir).expanduser()
        if cand.is_dir():
            start_path = cand.resolve()

    if sys_name == "Darwin":
        if start_path is not None:
            escaped = str(start_path).replace("\\", "\\\\").replace('"', '\\"')
            script = (
                f'POSIX path of (choose folder with prompt "Choose folder for transcripts" '
                f'default location POSIX file "{escaped}")'
            )
        else:
            script = 'POSIX path of (choose folder with prompt "Choose folder for transcripts")'
        proc = subprocess.run(
            ["osascript", "-e", script],
            capture_output=True,
            text=True,
        )
        if proc.returncode != 0:
            return None
        chosen = proc.stdout.strip().rstrip("/")
        return chosen or None

    if sys_name == "Windows":
        ps_script = (
            "Add-Type -AssemblyName System.Windows.Forms; "
            "$d = New-Object System.Windows.Forms.FolderBrowserDialog; "
            "$d.Description = 'Choose folder for transcripts'; "
            + (
                f"$d.SelectedPath = '{str(start_path)}'; "
                if start_path is not None
                else ""
            )
            + "if ($d.ShowDialog() -eq 'OK') { Write-Output $d.SelectedPath }"
        )
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_script],
            capture_output=True,
            text=True,
        )
        if proc.returncode != 0:
            return None
        chosen = proc.stdout.strip()
        return chosen or None

    # Linux: try zenity, then kdialog
    if shutil.which("zenity"):
        cmd = ["zenity", "--file-selection", "--directory", "--title=Choose folder for transcripts"]
        if start_path is not None:
            cmd.append(f"--filename={start_path}/")
        proc = subprocess.run(cmd, capture_output=True, text=True)
        if proc.returncode == 0 and proc.stdout.strip():
            return proc.stdout.strip()
        return None

    if shutil.which("kdialog"):
        cmd = ["kdialog", "--getexistingdirectory", str(start_path or Path.home())]
        proc = subprocess.run(cmd, capture_output=True, text=True)
        if proc.returncode == 0 and proc.stdout.strip():
            return proc.stdout.strip()
        return None

    raise RuntimeError(
        "No native folder dialog available on this system. Please type or paste the folder path directly."
    )


@dataclass
class TranscriptionJob:
    id: str
    item_id: str
    audio_path: Path
    model_id: str = ""
    output_dir: Path | None = None
    language: str = "auto"
    transcript_mode: str = "clean"
    word_timestamps: bool = True
    status: str = "queued"  # queued | loading_model | transcribing | completed | error | cancelled
    stage_message: str = "Waiting in queue…"
    queue_position: int | None = None
    started_at: float = field(default_factory=time.time)
    finished_at: float | None = None
    error: str | None = None
    progress: float = 0.0
    partial_text: str = ""
    chunks_completed: int = 0
    events: list[dict[str, Any]] = field(default_factory=list)
    subscribers: list[queue.Queue[dict[str, Any]]] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "itemId": self.item_id,
            "audioFilename": self.audio_path.name,
            "modelId": self.model_id,
            "outputDir": str(self.output_dir) if self.output_dir else None,
            "language": self.language,
            "transcriptMode": self.transcript_mode,
            "wordTimestamps": self.word_timestamps,
            "status": self.status,
            "stageMessage": self.stage_message,
            "queuePosition": self.queue_position,
            "startedAt": self.started_at,
            "finishedAt": self.finished_at,
            "error": self.error,
            "progress": self.progress,
            "partialText": self.partial_text,
            "chunksCompleted": self.chunks_completed,
        }


class StudioState:
    def __init__(
        self, base_dir: Path | None = None, default_model: str | None = None
    ) -> None:
        self.base_dir = (base_dir or Path.cwd()).resolve()
        self.audio_dir = self.base_dir / AUDIO_DIR
        self.output_dir = self.base_dir / OUTPUT_DIR
        self.settings_path = self.base_dir / ".studio_settings.json"
        self.audio_dir.mkdir(exist_ok=True)
        self.output_dir.mkdir(exist_ok=True)
        self.default_output_dir: Path = self._load_default_output_dir()

        self.runtime = detect_runtime()
        self.engine = TranscriptionEngine(self.runtime)

        self._lock = threading.Lock()
        self._model_lock = threading.Lock()
        self.active_model_id: str = (
            default_model.strip() if default_model and default_model.strip() else self.runtime.default_model
        )
        self._model_status: str = (
            "unavailable" if self.runtime.backend == "unavailable" else "idle"
        )
        self._model_error: str | None = (
            "No local STT engine installed. Run `uv sync`."
            if self.runtime.backend == "unavailable"
            else None
        )
        self.jobs: dict[str, TranscriptionJob] = {}
        self._pending_jobs: list[TranscriptionJob] = []
        self._job_queue: queue.Queue[TranscriptionJob] = queue.Queue()
        self._worker_thread = threading.Thread(
            target=self._worker_loop, name="cadence-transcription-worker", daemon=True
        )
        self._worker_thread.start()

    def _refresh_queue_positions(self) -> None:
        with self._lock:
            queued = [j for j in self._pending_jobs if j.status == "queued"]
            self._pending_jobs = queued
            updates: list[TranscriptionJob] = []
            for idx, j in enumerate(queued, start=1):
                new_msg = (
                    "Next in queue…" if idx == 1 else f"Waiting in queue (#{idx})…"
                )
                if j.queue_position != idx or j.stage_message != new_msg:
                    j.queue_position = idx
                    j.stage_message = new_msg
                    updates.append(j)
        for j in updates:
            self._emit(j)

    def _worker_loop(self) -> None:
        while True:
            job = self._job_queue.get()
            try:
                with self._lock:
                    if job in self._pending_jobs:
                        self._pending_jobs.remove(job)
                    if job.status == "cancelled":
                        continue
                    job.queue_position = None
                self._refresh_queue_positions()
                self._run_job(job)
            finally:
                self._job_queue.task_done()

    def cancel_job(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self.jobs.get(job_id)
            if job is None:
                return None
            if job.status != "queued":
                raise ValueError("Only queued jobs that have not started can be cancelled")
            job.status = "cancelled"
            job.queue_position = None
            job.stage_message = "Cancelled"
            job.finished_at = time.time()
            if job in self._pending_jobs:
                self._pending_jobs.remove(job)
        self._emit(job)
        self._refresh_queue_positions()
        return job.to_dict()

    def _emit(self, job: TranscriptionJob) -> None:
        payload = job.to_dict()
        with self._lock:
            job.events.append(payload)
            subscribers = list(job.subscribers)
        for sub in subscribers:
            try:
                sub.put_nowait(payload)
            except queue.Full:
                pass

    def _load_default_output_dir(self) -> Path:
        if self.settings_path.is_file():
            try:
                data = json.loads(self.settings_path.read_text(encoding="utf-8"))
                raw = data.get("defaultOutputDir")
                if isinstance(raw, str) and raw.strip():
                    return Path(raw).expanduser().resolve()
            except (OSError, json.JSONDecodeError):
                pass
        return self.output_dir

    def _resolve_output_dir(self, dir_str: str | None) -> Path:
        if not dir_str or not dir_str.strip():
            return self.default_output_dir
        target = Path(dir_str.strip()).expanduser()
        if not target.is_absolute():
            target = (self.base_dir / target).resolve()
        else:
            target = target.resolve()
        if target.exists() and not target.is_dir():
            raise ValueError(f"Path is a file, not a folder: {target}")
        target.mkdir(parents=True, exist_ok=True)
        return target

    def set_default_output_dir(self, dir_str: str) -> dict[str, Any]:
        target = self._resolve_output_dir(dir_str)
        self.default_output_dir = target
        try:
            existing = (
                json.loads(self.settings_path.read_text(encoding="utf-8"))
                if self.settings_path.is_file()
                else {}
            )
        except (OSError, json.JSONDecodeError):
            existing = {}
        existing["defaultOutputDir"] = str(target)
        self.settings_path.write_text(
            json.dumps(existing, indent=2, ensure_ascii=False), encoding="utf-8"
        )
        return self.get_status()

    def set_active_model(self, model_id: str) -> dict[str, Any]:
        cleaned = model_id.strip()
        if not cleaned:
            raise ValueError("Model ID or local path cannot be empty")
        with self._model_lock:
            self.active_model_id = cleaned
            if self.engine.loaded_model_id != cleaned:
                self._model_status = "idle"
                self._model_error = None
            else:
                self._model_status = "ready"
        return self.get_status()

    def get_status(self) -> dict[str, Any]:
        return {
            "modelId": self.active_model_id,
            "loadedModelId": self.engine.loaded_model_id,
            "modelStatus": self._model_status,
            "modelError": self._model_error,
            "runtime": {
                "backend": self.runtime.backend,
                "device": self.runtime.device,
                "label": self.runtime.label,
                "platform": self.runtime.platform_name,
            },
            "modelPresets": get_presets_for_runtime(self.runtime),
            "languages": SUPPORTED_LANGUAGES,
            "audioDir": str(self.audio_dir),
            "outputDir": str(self.output_dir),
            "defaultOutputDir": str(self.default_output_dir),
            "activeJobs": [
                j.to_dict()
                for j in self.jobs.values()
                if j.status in ("queued", "loading_model", "transcribing")
            ],
        }

    def _find_audio_for_stem(self, stem: str) -> Path | None:
        if not self.audio_dir.exists():
            return None
        for path in sorted(self.audio_dir.iterdir()):
            if (
                path.is_file()
                and path.suffix.lower() in SUPPORTED_AUDIO_EXTENSIONS
                and path.stem == stem
            ):
                return path
        return None

    def _read_meta(self, stem: str) -> dict[str, Any] | None:
        meta_path = self.output_dir / f"{stem}.json"
        if not meta_path.is_file():
            return None
        try:
            return json.loads(meta_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None

    def _active_job_for_item(self, item_id: str) -> TranscriptionJob | None:
        latest: TranscriptionJob | None = None
        for job in self.jobs.values():
            if job.item_id == item_id:
                if latest is None or job.started_at > latest.started_at:
                    latest = job
        return latest

    def _resolve_txt_path(self, stem: str, meta: dict[str, Any] | None) -> Path:
        if isinstance(meta, dict) and isinstance(meta.get("savedPath"), str):
            custom = Path(meta["savedPath"]).expanduser()
            if custom.is_file():
                return custom
        return self.output_dir / f"{stem}.txt"

    def _build_item_summary(self, stem: str, include_content: bool = False) -> dict[str, Any] | None:
        audio_path = self._find_audio_for_stem(stem)
        meta = self._read_meta(stem)
        txt_path = self._resolve_txt_path(stem, meta)

        if audio_path is None and not txt_path.is_file():
            return None

        text = ""
        if txt_path.is_file():
            try:
                text = txt_path.read_text(encoding="utf-8").strip()
            except OSError:
                text = ""

        word_count = len(text.split()) if text else 0
        has_transcript = bool(text) or txt_path.is_file()
        segments = meta.get("segments", []) if isinstance(meta, dict) else []
        has_timestamps = bool(segments)

        duration = meta.get("duration") if isinstance(meta, dict) else None
        if duration is None and segments:
            try:
                duration = max(float(seg.get("end", 0.0)) for seg in segments)
            except (TypeError, ValueError):
                duration = None

        audio_size = audio_path.stat().st_size if audio_path and audio_path.is_file() else None
        mtime_candidates = []
        if audio_path and audio_path.is_file():
            mtime_candidates.append(audio_path.stat().st_mtime)
        if txt_path.is_file():
            mtime_candidates.append(txt_path.stat().st_mtime)
        updated_at = max(mtime_candidates) if mtime_candidates else time.time()

        job = self._active_job_for_item(stem)
        job_dict = (
            job.to_dict()
            if job and job.status in ("queued", "loading_model", "transcribing", "error")
            else None
        )

        title = (
            meta.get("title")
            if isinstance(meta, dict) and meta.get("title")
            else stem.replace("_", " ").replace("-", " ").strip()
        )

        item: dict[str, Any] = {
            "id": stem,
            "title": title,
            "audioFilename": audio_path.name if audio_path else None,
            "audioUrl": (
                f"/api/audio/{urllib.parse.quote(audio_path.name)}"
                if audio_path
                else None
            ),
            "audioSize": audio_size,
            "hasTranscript": has_transcript,
            "hasTimestamps": has_timestamps,
            "wordCount": word_count,
            "duration": duration,
            "language": meta.get("language", "auto") if isinstance(meta, dict) else "auto",
            "transcriptMode": (
                meta.get("transcriptMode", "clean") if isinstance(meta, dict) else "clean"
            ),
            "updatedAt": updated_at,
            "preview": (text[:180] + "…") if len(text) > 180 else text,
            "activeJob": job_dict,
        }

        if include_content:
            item["text"] = text
            item["segments"] = segments
            item["elapsedSeconds"] = (
                meta.get("elapsedSeconds") if isinstance(meta, dict) else None
            )
            item["modelId"] = (
                meta.get("modelId", self.active_model_id)
                if isinstance(meta, dict)
                else self.active_model_id
            )
            item["savedPath"] = str(txt_path) if txt_path.is_file() else None

        return item

    def list_items(self) -> list[dict[str, Any]]:
        stems: set[str] = set()
        if self.audio_dir.exists():
            for p in self.audio_dir.iterdir():
                if p.is_file() and p.suffix.lower() in SUPPORTED_AUDIO_EXTENSIONS:
                    stems.add(p.stem)
        if self.output_dir.exists():
            for p in self.output_dir.iterdir():
                if p.is_file() and p.suffix.lower() == ".txt":
                    stems.add(p.stem)

        items = []
        for stem in stems:
            summary = self._build_item_summary(stem, include_content=False)
            if summary is not None:
                items.append(summary)

        items.sort(key=lambda x: x["updatedAt"], reverse=True)
        return items

    def get_item(self, item_id: str) -> dict[str, Any] | None:
        return self._build_item_summary(item_id, include_content=True)

    def save_uploaded_audio(self, filename: str, data: bytes) -> dict[str, Any]:
        ext = Path(filename).suffix.lower()
        if ext not in SUPPORTED_AUDIO_EXTENSIONS:
            ext = ".webm" if "webm" in filename.lower() else ".wav"
        stem = _safe_stem(filename)

        # Avoid clobbering an existing file with the same name
        candidate_stem = stem
        counter = 2
        while (self.audio_dir / f"{candidate_stem}{ext}").exists() or (
            self.output_dir / f"{candidate_stem}.txt"
        ).exists():
            candidate_stem = f"{stem}_{counter}"
            counter += 1

        dest = self.audio_dir / f"{candidate_stem}{ext}"
        dest.write_bytes(data)
        summary = self._build_item_summary(candidate_stem, include_content=True)
        assert summary is not None
        return summary

    def update_transcript(
        self,
        item_id: str,
        *,
        text: str | None = None,
        title: str | None = None,
        output_dir: str | None = None,
    ) -> dict[str, Any] | None:
        existing = self._build_item_summary(item_id, include_content=True)
        if existing is None:
            return None

        meta = self._read_meta(item_id) or {}
        current_txt = self._resolve_txt_path(item_id, meta)

        if output_dir is not None:
            new_dir = self._resolve_output_dir(output_dir)
            new_txt = new_dir / f"{item_id}.txt"
            content_to_write = (
                text.strip() + "\n"
                if text is not None
                else (current_txt.read_text(encoding="utf-8") if current_txt.is_file() else "")
            )
            new_txt.write_text(content_to_write, encoding="utf-8")
            if current_txt.is_file() and current_txt.resolve() != new_txt.resolve():
                try:
                    current_txt.unlink()
                except OSError:
                    pass
            meta["savedPath"] = str(new_txt)
        elif text is not None:
            current_txt.parent.mkdir(parents=True, exist_ok=True)
            current_txt.write_text(text.strip() + "\n", encoding="utf-8")
            meta["savedPath"] = str(current_txt)

        if title is not None:
            meta["title"] = title.strip() or item_id
        if text is not None:
            meta["editedAt"] = time.time()

        meta_path = self.output_dir / f"{item_id}.json"
        meta_path.write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")

        return self._build_item_summary(item_id, include_content=True)

    def delete_item(self, item_id: str, delete_audio: bool = True) -> bool:
        deleted = False
        meta = self._read_meta(item_id)
        if isinstance(meta, dict) and isinstance(meta.get("savedPath"), str):
            custom_txt = Path(meta["savedPath"]).expanduser()
            if custom_txt.is_file():
                custom_txt.unlink()
                deleted = True
        if delete_audio:
            audio_path = self._find_audio_for_stem(item_id)
            if audio_path and audio_path.is_file():
                audio_path.unlink()
                deleted = True
        for suffix in (".txt", ".json"):
            p = self.output_dir / f"{item_id}{suffix}"
            if p.is_file():
                p.unlink()
                deleted = True
        return deleted

    def start_transcription(
        self,
        item_id: str,
        *,
        model_id: str | None = None,
        output_dir: str | None = None,
        language: str = "auto",
        transcript_mode: str = "clean",
        word_timestamps: bool = True,
    ) -> TranscriptionJob:
        if language not in LANGUAGE_CODES:
            raise ValueError(f"Unsupported language: {language}")
        if transcript_mode not in ("clean", "verbatim"):
            raise ValueError("transcript_mode must be 'clean' or 'verbatim'")

        chosen_model = (model_id or self.active_model_id).strip() or self.active_model_id
        target_dir = self._resolve_output_dir(output_dir)
        audio_path = self._find_audio_for_stem(item_id)
        if audio_path is None:
            raise FileNotFoundError(f"Audio file not found for item: {item_id}")

        job = TranscriptionJob(
            id=uuid.uuid4().hex[:12],
            item_id=item_id,
            audio_path=audio_path,
            model_id=chosen_model,
            output_dir=target_dir,
            language=language,
            transcript_mode=transcript_mode,
            word_timestamps=word_timestamps,
        )
        with self._lock:
            self.jobs[job.id] = job
            self._pending_jobs.append(job)
            job.queue_position = len(self._pending_jobs)
            job.stage_message = (
                "Next in queue…"
                if job.queue_position == 1
                else f"Waiting in queue (#{job.queue_position})…"
            )
        self._emit(job)
        self._job_queue.put(job)
        return job

    def _run_job(self, job: TranscriptionJob) -> None:
        try:
            job.status = "loading_model"
            job.stage_message = (
                "Preparing transcription engine (first run downloads files once)…"
                if self.engine.loaded_model_id != job.model_id
                else "Getting ready…"
            )
            job.progress = 0.15
            self._emit(job)

            with self._model_lock:
                self.active_model_id = job.model_id
                self._model_status = "loading"
                self._model_error = None
                try:
                    self.engine.load(job.model_id)
                    self._model_status = "ready"
                except Exception as exc:
                    self._model_status = "unavailable"
                    self._model_error = str(exc)
                    raise

            job.status = "transcribing"
            job.stage_message = "Listening and transcribing on your device…"
            job.progress = 0.18
            self._emit(job)

            def _on_chunk(chunk_text: str, ratio: float | None) -> None:
                job.chunks_completed += 1
                job.partial_text = (
                    f"{job.partial_text} {chunk_text}".strip()
                    if job.partial_text
                    else chunk_text
                )
                word_count = len(job.partial_text.split())
                job.stage_message = (
                    f"Transcribing… ({word_count:,} words so far)"
                )
                if ratio is not None:
                    job.progress = round(min(0.96, 0.18 + ratio * 0.78), 3)
                else:
                    job.progress = round(min(0.92, job.progress + 0.06), 3)
                self._emit(job)

            output = self.engine.transcribe(
                job.audio_path,
                model_id=job.model_id,
                language=job.language,
                transcript_mode=job.transcript_mode,
                word_timestamps=job.word_timestamps,
                on_chunk=_on_chunk,
            )
            elapsed = output["elapsedSeconds"]
            text = output["text"]
            segments = output["segments"]
            duration = output["duration"]

            target_dir = job.output_dir or self.default_output_dir
            target_dir.mkdir(parents=True, exist_ok=True)
            txt_path = target_dir / f"{job.item_id}.txt"
            txt_path.write_text(text + "\n", encoding="utf-8")

            self.output_dir.mkdir(exist_ok=True)
            existing_meta = self._read_meta(job.item_id) or {}
            meta = {
                **existing_meta,
                "modelId": job.model_id,
                "backend": self.runtime.backend,
                "savedPath": str(txt_path),
                "language": job.language,
                "transcriptMode": job.transcript_mode,
                "wordTimestamps": job.word_timestamps,
                "elapsedSeconds": elapsed,
                "duration": duration,
                "transcribedAt": time.time(),
                "segments": segments,
            }
            meta_path = self.output_dir / f"{job.item_id}.json"
            meta_path.write_text(
                json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8"
            )

            job.status = "completed"
            job.stage_message = f"Completed in {elapsed:.1f}s"
            job.progress = 1.0
            job.finished_at = time.time()
            self._emit(job)
        except Exception as exc:
            job.status = "error"
            job.error = str(exc)
            job.stage_message = "Transcription failed"
            job.finished_at = time.time()
            self._emit(job)

    def export_item(self, item_id: str, fmt: str) -> tuple[str, str, str] | None:
        item = self.get_item(item_id)
        if item is None:
            return None

        text = item.get("text", "")
        segments = item.get("segments", [])
        title = item.get("title", item_id)

        if fmt == "txt":
            return (f"{item_id}.txt", "text/plain; charset=utf-8", text + "\n")

        if fmt == "md":
            lines = [f"# {title}", ""]
            lines.append(
                f"- **Words:** {item['wordCount']}  "
                f"- **Mode:** {item['transcriptMode']}  "
                f"- **Language:** {item['language']}"
            )
            lines.append("")
            if segments:
                for seg in segments:
                    ts = _format_vtt_time(float(seg.get("start", 0.0))).split(".")[0]
                    lines.append(f"**[{ts}]** {seg.get('text', '').strip()}")
                    lines.append("")
            else:
                lines.append(text)
            return (f"{item_id}.md", "text/markdown; charset=utf-8", "\n".join(lines).strip() + "\n")

        if fmt == "srt":
            blocks = []
            if segments:
                for idx, seg in enumerate(segments, start=1):
                    start = _format_srt_time(float(seg.get("start", 0.0)))
                    end = _format_srt_time(float(seg.get("end", 0.0)))
                    seg_text = seg.get("text", "").strip()
                    if seg_text:
                        blocks.append(f"{idx}\n{start} --> {end}\n{seg_text}")
            else:
                blocks.append(f"1\n00:00:00,000 --> 00:00:10,000\n{text}")
            return (f"{item_id}.srt", "application/x-subrip; charset=utf-8", "\n\n".join(blocks) + "\n")

        if fmt == "vtt":
            blocks = ["WEBVTT", ""]
            if segments:
                for seg in segments:
                    start = _format_vtt_time(float(seg.get("start", 0.0)))
                    end = _format_vtt_time(float(seg.get("end", 0.0)))
                    seg_text = seg.get("text", "").strip()
                    if seg_text:
                        blocks.append(f"{start} --> {end}\n{seg_text}\n")
            else:
                blocks.append(f"00:00:00.000 --> 00:00:10.000\n{text}\n")
            return (f"{item_id}.vtt", "text/vtt; charset=utf-8", "\n".join(blocks))

        if fmt == "json":
            payload = {
                "id": item["id"],
                "title": title,
                "modelId": item.get("modelId", self.active_model_id),
                "language": item.get("language", "auto"),
                "transcriptMode": item.get("transcriptMode", "clean"),
                "duration": item.get("duration"),
                "wordCount": item.get("wordCount", 0),
                "text": text,
                "segments": segments,
            }
            return (
                f"{item_id}.json",
                "application/json; charset=utf-8",
                json.dumps(payload, indent=2, ensure_ascii=False) + "\n",
            )

        return None


def make_handler(state: StudioState, dist_dir: Path) -> type[BaseHTTPRequestHandler]:
    class StudioHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            # Keep server output concise
            pass

        def _send_cors_headers(self) -> None:
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Filename")

        def _send_json(self, data: Any, status: int = HTTPStatus.OK) -> None:
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _send_error_json(self, message: str, status: int = HTTPStatus.BAD_REQUEST) -> None:
            self._send_json({"error": message}, status=status)

        def _read_json_body(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0:
                return {}
            raw = self.rfile.read(length)
            return json.loads(raw.decode("utf-8"))

        def do_OPTIONS(self) -> None:
            self.send_response(HTTPStatus.NO_CONTENT)
            self._send_cors_headers()
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            query = urllib.parse.parse_qs(parsed.query)

            if path == "/api/status":
                self._send_json(state.get_status())
                return

            if path == "/api/items":
                self._send_json({"items": state.list_items()})
                return

            if path.startswith("/api/items/"):
                parts = [urllib.parse.unquote(p) for p in path[len("/api/items/"):].split("/") if p]
                if len(parts) == 1:
                    item = state.get_item(parts[0])
                    if item is None:
                        self._send_error_json("Item not found", HTTPStatus.NOT_FOUND)
                        return
                    self._send_json(item)
                    return
                if len(parts) == 2 and parts[1] == "export":
                    fmt = query.get("format", ["txt"])[0].lower()
                    exported = state.export_item(parts[0], fmt)
                    if exported is None:
                        self._send_error_json("Export failed or unsupported format", HTTPStatus.BAD_REQUEST)
                        return
                    filename, content_type, content = exported
                    data = content.encode("utf-8")
                    self.send_response(HTTPStatus.OK)
                    self._send_cors_headers()
                    self.send_header("Content-Type", content_type)
                    self.send_header(
                        "Content-Disposition", f'attachment; filename="{filename}"'
                    )
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                    return

            if path.startswith("/api/jobs/"):
                parts = [p for p in path[len("/api/jobs/"):].split("/") if p]
                if len(parts) == 1:
                    job = state.jobs.get(parts[0])
                    if job is None:
                        self._send_error_json("Job not found", HTTPStatus.NOT_FOUND)
                        return
                    self._send_json(job.to_dict())
                    return
                if len(parts) == 2 and parts[1] == "events":
                    self._handle_job_sse(parts[0])
                    return

            if path.startswith("/api/audio/"):
                filename = urllib.parse.unquote(path[len("/api/audio/"):])
                # Prevent path traversal
                if "/" in filename or "\\" in filename or ".." in filename:
                    self._send_error_json("Invalid filename", HTTPStatus.BAD_REQUEST)
                    return
                audio_path = state.audio_dir / filename
                if not audio_path.is_file():
                    self._send_error_json("Audio file not found", HTTPStatus.NOT_FOUND)
                    return
                self._serve_file_with_range(audio_path)
                return

            # Serve frontend static build (SPA fallback)
            self._serve_spa(path)

        def do_POST(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path

            if path == "/api/pick-folder":
                try:
                    body = self._read_json_body()
                    picked = _pick_native_folder(str(body.get("initialDir", "")))
                    self._send_json({"path": picked, "cancelled": picked is None})
                except Exception as exc:
                    self._send_error_json(str(exc), HTTPStatus.BAD_REQUEST)
                return

            if path == "/api/upload":
                length = int(self.headers.get("Content-Length", "0"))
                if length <= 0:
                    self._send_error_json("Empty upload body")
                    return
                raw_name = self.headers.get("X-Filename", f"recording_{int(time.time())}.webm")
                filename = urllib.parse.unquote(raw_name)
                data = self.rfile.read(length)
                item = state.save_uploaded_audio(filename, data)
                self._send_json(item, status=HTTPStatus.CREATED)
                return

            if path.startswith("/api/items/") and path.endswith("/transcribe"):
                item_id = urllib.parse.unquote(
                    path[len("/api/items/") : -len("/transcribe")].strip("/")
                )
                try:
                    body = self._read_json_body()
                    job = state.start_transcription(
                        item_id,
                        model_id=body.get("modelId"),
                        output_dir=body.get("outputDir"),
                        language=str(body.get("language", "auto")),
                        transcript_mode=str(body.get("transcriptMode", "clean")),
                        word_timestamps=bool(body.get("wordTimestamps", True)),
                    )
                    self._send_json(job.to_dict(), status=HTTPStatus.ACCEPTED)
                except FileNotFoundError as exc:
                    self._send_error_json(str(exc), HTTPStatus.NOT_FOUND)
                except ValueError as exc:
                    self._send_error_json(str(exc), HTTPStatus.BAD_REQUEST)
                return

            self._send_error_json("Not found", HTTPStatus.NOT_FOUND)

        def do_PUT(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path

            if path == "/api/model":
                try:
                    body = self._read_json_body()
                    status = state.set_active_model(str(body.get("modelId", "")))
                    self._send_json(status)
                except (json.JSONDecodeError, ValueError) as exc:
                    self._send_error_json(str(exc), HTTPStatus.BAD_REQUEST)
                return

            if path == "/api/settings":
                try:
                    body = self._read_json_body()
                    if "defaultOutputDir" not in body:
                        self._send_error_json("Missing defaultOutputDir")
                        return
                    status = state.set_default_output_dir(str(body["defaultOutputDir"]))
                    self._send_json(status)
                except (json.JSONDecodeError, ValueError, OSError) as exc:
                    self._send_error_json(str(exc), HTTPStatus.BAD_REQUEST)
                return

            if path.startswith("/api/items/"):
                item_id = urllib.parse.unquote(path[len("/api/items/"):].strip("/"))
                try:
                    body = self._read_json_body()
                except json.JSONDecodeError:
                    self._send_error_json("Invalid JSON body")
                    return
                try:
                    updated = state.update_transcript(
                        item_id,
                        text=body.get("text") if "text" in body else None,
                        title=body.get("title") if "title" in body else None,
                        output_dir=body.get("outputDir") if "outputDir" in body else None,
                    )
                except (ValueError, OSError) as exc:
                    self._send_error_json(str(exc), HTTPStatus.BAD_REQUEST)
                    return
                if updated is None:
                    self._send_error_json("Item not found", HTTPStatus.NOT_FOUND)
                    return
                self._send_json(updated)
                return

            self._send_error_json("Not found", HTTPStatus.NOT_FOUND)

        def do_DELETE(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            query = urllib.parse.parse_qs(parsed.query)

            if path.startswith("/api/jobs/"):
                job_id = urllib.parse.unquote(path[len("/api/jobs/"):].strip("/"))
                try:
                    cancelled = state.cancel_job(job_id)
                except ValueError as exc:
                    self._send_error_json(str(exc), HTTPStatus.CONFLICT)
                    return
                if cancelled is None:
                    self._send_error_json("Job not found", HTTPStatus.NOT_FOUND)
                    return
                self._send_json(cancelled)
                return

            if path.startswith("/api/items/"):
                item_id = urllib.parse.unquote(path[len("/api/items/"):].strip("/"))
                delete_audio = query.get("deleteAudio", ["true"])[0].lower() != "false"
                ok = state.delete_item(item_id, delete_audio=delete_audio)
                if not ok:
                    self._send_error_json("Item not found", HTTPStatus.NOT_FOUND)
                    return
                self._send_json({"deleted": True, "id": item_id})
                return

            self._send_error_json("Not found", HTTPStatus.NOT_FOUND)

        def _handle_job_sse(self, job_id: str) -> None:
            job = state.jobs.get(job_id)
            if job is None:
                self._send_error_json("Job not found", HTTPStatus.NOT_FOUND)
                return

            self.send_response(HTTPStatus.OK)
            self._send_cors_headers()
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.end_headers()

            sub: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=32)
            with state._lock:
                job.subscribers.append(sub)
                current = job.to_dict()

            try:
                self.wfile.write(f"data: {json.dumps(current)}\n\n".encode("utf-8"))
                self.wfile.flush()
                if current["status"] in ("completed", "error", "cancelled"):
                    return

                while True:
                    try:
                        event = sub.get(timeout=15.0)
                        self.wfile.write(f"data: {json.dumps(event)}\n\n".encode("utf-8"))
                        self.wfile.flush()
                        if event["status"] in ("completed", "error", "cancelled"):
                            break
                    except queue.Empty:
                        self.wfile.write(b": heartbeat\n\n")
                        self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                pass
            finally:
                with state._lock:
                    if sub in job.subscribers:
                        job.subscribers.remove(sub)

        def _serve_file_with_range(self, file_path: Path) -> None:
            file_size = file_path.stat().st_size
            content_type, _ = mimetypes.guess_type(str(file_path))
            if not content_type:
                content_type = "application/octet-stream"

            range_header = self.headers.get("Range")
            if range_header and range_header.startswith("bytes="):
                spec = range_header[6:].split(",")[0].strip()
                start_str, end_str = spec.split("-", 1)
                start = int(start_str) if start_str else 0
                end = int(end_str) if end_str else file_size - 1
                end = min(end, file_size - 1)
                if start > end or start >= file_size:
                    self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                    self.send_header("Content-Range", f"bytes */{file_size}")
                    self.end_headers()
                    return

                length = end - start + 1
                self.send_response(HTTPStatus.PARTIAL_CONTENT)
                self._send_cors_headers()
                self.send_header("Content-Type", content_type)
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
                self.send_header("Content-Length", str(length))
                self.end_headers()

                try:
                    with file_path.open("rb") as f:
                        f.seek(start)
                        remaining = length
                        while remaining > 0:
                            chunk = f.read(min(65536, remaining))
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                            remaining -= len(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    pass
                return

            self.send_response(HTTPStatus.OK)
            self._send_cors_headers()
            self.send_header("Content-Type", content_type)
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(file_size))
            self.end_headers()
            try:
                with file_path.open("rb") as f:
                    shutil.copyfileobj(f, self.wfile)
            except (BrokenPipeError, ConnectionResetError):
                pass

        def _serve_spa(self, req_path: str) -> None:
            if not dist_dir.exists():
                self._send_error_json(
                    "Frontend build not found. Run `npm run build` in web/ first.",
                    HTTPStatus.SERVICE_UNAVAILABLE,
                )
                return

            clean_path = req_path.lstrip("/") or "index.html"
            candidate = (dist_dir / clean_path).resolve()
            if not str(candidate).startswith(str(dist_dir.resolve())) or not candidate.is_file():
                candidate = dist_dir / "index.html"

            if not candidate.is_file():
                self._send_error_json("index.html not found", HTTPStatus.NOT_FOUND)
                return

            content_type, _ = mimetypes.guess_type(str(candidate))
            if not content_type:
                content_type = "application/octet-stream"
            data = candidate.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", content_type)
            if candidate.name == "index.html":
                self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    return StudioHandler


class ReusableThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True


def _snapshot_python_mtimes(watch_dir: Path) -> dict[Path, int]:
    mtimes: dict[Path, int] = {}
    for p in watch_dir.rglob("*.py"):
        try:
            mtimes[p] = p.stat().st_mtime_ns
        except OSError:
            pass
    return mtimes


def _run_with_reload(
    host: str,
    port: int,
    model_id: str | None,
    open_browser: bool,
) -> None:
    watch_dir = Path(__file__).resolve().parent
    base_cmd = [
        sys.executable,
        "-m",
        "transcription_tool.server",
        "--host",
        host,
        "--port",
        str(port),
    ]
    if model_id:
        base_cmd.extend(["--model", model_id])

    first_launch = True
    last_mtimes = _snapshot_python_mtimes(watch_dir)
    proc: subprocess.Popen[bytes] | None = None

    try:
        while True:
            cmd = list(base_cmd)
            if first_launch and open_browser:
                cmd.append("--open")
            first_launch = False

            proc = subprocess.Popen(cmd)
            while proc.poll() is None:
                time.sleep(0.75)
                current = _snapshot_python_mtimes(watch_dir)
                if current != last_mtimes:
                    last_mtimes = current
                    print("\nDetected code change — reloading Transcription Studio…", flush=True)
                    proc.terminate()
                    try:
                        proc.wait(timeout=4)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                        proc.wait()
                    break
            else:
                # Child exited on its own (e.g., port conflict or error)
                if proc.returncode != 0:
                    sys.exit(proc.returncode)
                break
    except KeyboardInterrupt:
        if proc is not None and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                proc.kill()
        print("\nShutting down Transcription Studio…")


def run_server(
    host: str = "127.0.0.1",
    port: int = 8420,
    model_id: str | None = None,
    open_browser: bool = False,
) -> None:
    state = StudioState(default_model=model_id)
    handler_cls = make_handler(state, WEB_DIST_DIR)
    server = ReusableThreadingHTTPServer((host, port), handler_cls)
    url = f"http://{host}:{port}"
    print(
        f"Transcription Studio running at {url} "
        f"[{state.runtime.label} · {state.active_model_id}]",
        flush=True,
    )
    if open_browser:
        threading.Timer(0.35, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down Transcription Studio…")
    finally:
        server.server_close()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Run the local cross-platform transcription studio."
    )
    parser.add_argument("--host", default=os.environ.get("HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8420")))
    parser.add_argument(
        "--model",
        default=os.environ.get("MODEL_ID") or None,
        help="Default Hugging Face model ID or local path",
    )
    parser.add_argument(
        "--open",
        action="store_true",
        help="Open the studio automatically in the default web browser",
    )
    parser.add_argument(
        "--reload",
        action="store_true",
        help="Automatically reload the server when Python source files change",
    )
    args = parser.parse_args()
    if args.reload:
        _run_with_reload(
            host=args.host,
            port=args.port,
            model_id=args.model,
            open_browser=args.open,
        )
    else:
        run_server(
            host=args.host,
            port=args.port,
            model_id=args.model,
            open_browser=args.open,
        )


if __name__ == "__main__":
    main()
