import argparse
from pathlib import Path

from .engines import DEFAULT_MLX_MODEL, TranscriptionEngine, detect_runtime

DEFAULT_AUDIO = Path("audio_files/anderson_dec09.mp3")
OUTPUT_DIR = Path("outputs")
MODEL_ID = DEFAULT_MLX_MODEL


def main() -> None:
    runtime = detect_runtime()
    parser = argparse.ArgumentParser(
        description="Transcribe an audio file locally and save it under outputs/."
    )
    parser.add_argument(
        "audio",
        type=Path,
        nargs="?",
        default=DEFAULT_AUDIO,
        help=f"audio file to transcribe (default: {DEFAULT_AUDIO})",
    )
    parser.add_argument(
        "--language", default="auto", help="model language code (default: auto)"
    )
    parser.add_argument(
        "--model",
        default=runtime.default_model,
        help=f"Hugging Face model ID or local path (default: {runtime.default_model})",
    )
    args = parser.parse_args()

    if not args.audio.is_file():
        parser.error(f"audio file not found: {args.audio}")

    output_path = OUTPUT_DIR / f"{args.audio.stem}.txt"
    if output_path.exists():
        parser.exit(1, f"Transcript already exists: {output_path}\n")

    engine = TranscriptionEngine(runtime)
    result = engine.transcribe(
        args.audio,
        model_id=args.model,
        language=args.language,
        transcript_mode="clean",
        word_timestamps=False,
    )

    try:
        OUTPUT_DIR.mkdir(exist_ok=True)
        with output_path.open("x", encoding="utf-8") as transcript:
            transcript.write(result["text"].strip() + "\n")
    except OSError as exc:
        parser.exit(1, f"Could not save transcript to {output_path}: {exc}\n")

    print(f"Saved transcript to {output_path} ({runtime.label}, {result['elapsedSeconds']}s)")
