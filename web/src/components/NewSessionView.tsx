import { useEffect, useRef, useState } from "react";
import {
  AudioWaveform,
  ChevronRight,
  Cpu,
  ExternalLink,
  FileAudio,
  Folder,
  FolderOpen,
  Globe,
  Mic,
  Play,
  Plus,
  Sparkles,
  Square,
  Upload,
  X,
} from "lucide-react";
import { pickFolder } from "../api";
import type { LanguageOption, ModelPreset } from "../types";
import { formatBytes, formatTime } from "../utils/format";

export interface SelectedAudioFile {
  id: string;
  blob: Blob;
  filename: string;
  previewUrl: string;
  duration: number | null;
}

interface NewSessionViewProps {
  languages: LanguageOption[];
  activeModelId: string;
  modelPresets: ModelPreset[];
  defaultOutputDir: string;
  isSubmitting: boolean;
  onOpenModelPicker: () => void;
  onSaveDefaultOutputDir: (dir: string) => Promise<void>;
  onStartUploadAndTranscribe: (
    files: { blob: Blob; filename: string }[],
    options: {
      modelId: string;
      outputDir: string;
      language: string;
      transcriptMode: "clean" | "verbatim";
      wordTimestamps: boolean;
    }
  ) => Promise<void>;
}

const DEFAULT_LANGUAGES: LanguageOption[] = [
  { code: "auto", label: "Auto-detect" },
  { code: "en", label: "English" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "ar", label: "Arabic" },
  { code: "zh", label: "Chinese" },
  { code: "ja", label: "Japanese" },
  { code: "ko", label: "Korean" },
  { code: "it", label: "Italian" },
  { code: "pt", label: "Portuguese" },
  { code: "nl", label: "Dutch" },
  { code: "pl", label: "Polish" },
  { code: "el", label: "Greek" },
  { code: "vi", label: "Vietnamese" },
];

export function NewSessionView({
  languages,
  activeModelId,
  modelPresets,
  defaultOutputDir,
  isSubmitting,
  onOpenModelPicker,
  onSaveDefaultOutputDir,
  onStartUploadAndTranscribe,
}: NewSessionViewProps) {
  const [sourceTab, setSourceTab] = useState<"upload" | "record">("upload");
  const [dragActive, setDragActive] = useState(false);

  // Selected audio file(s) (from upload or mic recording)
  const [selectedFiles, setSelectedFiles] = useState<SelectedAudioFile[]>([]);
  const selectedFilesRef = useRef<SelectedAudioFile[]>([]);
  selectedFilesRef.current = selectedFiles;

  // Transcription options
  const [language, setLanguage] = useState("auto");
  const [transcriptMode, setTranscriptMode] = useState<"clean" | "verbatim">("clean");
  const [wordTimestamps, setWordTimestamps] = useState(true);
  const [outputDir, setOutputDir] = useState(defaultOutputDir);
  const [browsingFolder, setBrowsingFolder] = useState(false);

  useEffect(() => {
    setOutputDir(defaultOutputDir);
  }, [defaultOutputDir]);

  // Live microphone recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [recordError, setRecordError] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const liveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const langList = languages.length > 0 ? languages : DEFAULT_LANGUAGES;
  const activePreset = modelPresets.find((p) => p.id === activeModelId);
  const activeModelDisplay =
    activePreset?.name ?? activeModelId.split("/").pop() ?? activeModelId;
  const supportsTranscriptMode = activePreset
    ? activePreset.supportsTranscriptMode
    : activeModelId.toLowerCase().includes("cohere");

  useEffect(() => {
    return () => {
      selectedFilesRef.current.forEach((f) => URL.revokeObjectURL(f.previewUrl));
      stopMicCleanup();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addAudioCandidates = (incoming: { blob: Blob; filename: string }[], replace = false) => {
    if (incoming.length === 0) return;
    if (replace) {
      selectedFilesRef.current.forEach((f) => URL.revokeObjectURL(f.previewUrl));
    }
    const created: SelectedAudioFile[] = incoming.map(({ blob, filename }) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const previewUrl = URL.createObjectURL(blob);
      const probe = new Audio(previewUrl);
      probe.addEventListener("loadedmetadata", () => {
        if (Number.isFinite(probe.duration)) {
          setSelectedFiles((prev) =>
            prev.map((f) => (f.id === id ? { ...f, duration: probe.duration } : f))
          );
        }
      });
      return { id, blob, filename, previewUrl, duration: null };
    });
    setSelectedFiles((prev) => (replace ? created : [...prev, ...created]));
  };

  const removeFile = (id: string) => {
    setSelectedFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((f) => f.id !== id);
    });
  };

  const clearSelection = () => {
    selectedFilesRef.current.forEach((f) => URL.revokeObjectURL(f.previewUrl));
    setSelectedFiles([]);
  };

  const handleFilesPick = (fileList: FileList | null | undefined) => {
    if (!fileList || fileList.length === 0) return;
    const items = Array.from(fileList).map((f) => ({ blob: f, filename: f.name }));
    addAudioCandidates(items, false);
  };

  const stopMicCleanup = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
  };

  const drawLiveMeter = () => {
    const canvas = liveCanvasRef.current;
    const analyser = analyserRef.current;
    if (!canvas || !analyser) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const data = new Uint8Array(analyser.frequencyBinCount);
    const barCount = 48;

    const render = () => {
      analyser.getByteFrequencyData(data);
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const gap = 3;
      const barWidth = Math.max(2, (width - gap * (barCount - 1)) / barCount);

      for (let i = 0; i < barCount; i++) {
        const binIndex = Math.floor((i / barCount) * (data.length * 0.65));
        const amp = Math.max(0.08, data[binIndex] / 255);
        const h = amp * (height - 8);
        const x = i * (barWidth + gap);
        const y = (height - h) / 2;

        ctx.fillStyle = "#d94e2a";
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, h, 2);
        ctx.fill();
      }
      animFrameRef.current = requestAnimationFrame(render);
    };

    animFrameRef.current = requestAnimationFrame(render);
  };

  const startRecording = async () => {
    setRecordError(null);
    clearSelection();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const audioCtx = new AudioCtx();
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      analyserRef.current = analyser;

      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/mp4")
        ? "audio/mp4"
        : "";

      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      mediaRecorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        const ext = mimeType.includes("mp4") ? "m4a" : "webm";
        const blob = new Blob(chunksRef.current, {
          type: mimeType || "audio/webm",
        });
        const stamp = new Date()
          .toISOString()
          .slice(0, 16)
          .replace("T", "_")
          .replace(":", "-");
        addAudioCandidates([{ blob, filename: `voice_note_${stamp}.${ext}` }], true);
        stopMicCleanup();
      };

      recorder.start(250);
      setIsRecording(true);
      setRecordSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);

      requestAnimationFrame(drawLiveMeter);
    } catch (err) {
      setRecordError(
        err instanceof Error
          ? err.message
          : "Microphone access was denied or unavailable."
      );
      stopMicCleanup();
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const handleBrowseFolder = async () => {
    setBrowsingFolder(true);
    try {
      const picked = await pickFolder(outputDir);
      if (picked) setOutputDir(picked);
    } catch {
      // ignore if cancelled or unavailable
    } finally {
      setBrowsingFolder(false);
    }
  };

  const handleSubmit = async () => {
    if (selectedFiles.length === 0) return;
    await onStartUploadAndTranscribe(
      selectedFiles.map((f) => ({ blob: f.blob, filename: f.filename })),
      {
        modelId: activeModelId,
        outputDir: outputDir.trim() || defaultOutputDir,
        language,
        transcriptMode,
        wordTimestamps,
      }
    );
  };

  return (
    <div className="flex flex-1 flex-col overflow-y-auto px-5 py-6 sm:px-10 sm:py-8">
      <div className="mx-auto w-full max-w-2xl">
        {/* Editorial hero header */}
        <div className="mb-5">
          <h1 className="font-display text-[32px] leading-[1.08] tracking-tight text-[var(--ink-primary)] sm:text-[38px]">
            Turn speech into clean, searchable text.
          </h1>
          <p className="mt-1.5 text-[14px] leading-relaxed text-[var(--ink-secondary)]">
            Everything runs locally on your machine with zero cloud uploads. Drop a
            recording or capture a voice memo below.
          </p>
        </div>

        {/* Source switcher */}
        <div className="mb-4 inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-1 text-[13px]">
          <button
            onClick={() => setSourceTab("upload")}
            className={`flex items-center gap-2 rounded-md px-3.5 py-1.5 font-medium transition-all ${
              sourceTab === "upload"
                ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
                : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            }`}
          >
            <Upload className="h-3.5 w-3.5" />
            Upload Audio
          </button>
          <button
            onClick={() => setSourceTab("record")}
            className={`flex items-center gap-2 rounded-md px-3.5 py-1.5 font-medium transition-all ${
              sourceTab === "record"
                ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
                : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            }`}
          >
            <Mic className="h-3.5 w-3.5" />
            Record Mic
          </button>
        </div>

        {/* Source Card */}
        <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-xs sm:p-6">
          {sourceTab === "upload" ? (
            <div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg,.webm,.aac,.opus"
                onChange={(e) => {
                  handleFilesPick(e.target.files);
                  e.target.value = "";
                }}
                className="hidden"
              />

              {selectedFiles.length === 0 ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    handleFilesPick(e.dataTransfer.files);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-[1.5px] border-dashed px-6 py-8 text-center transition-all ${
                    dragActive
                      ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                      : "border-[var(--border-strong)] bg-[var(--bg-subtle)]/55 hover:border-[var(--ink-muted)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs">
                    <Upload className="h-5 w-5" />
                  </div>
                  <p className="text-[14.5px] font-medium text-[var(--ink-primary)]">
                    Drop one or more audio files here, or{" "}
                    <span className="text-[var(--accent)] underline underline-offset-2">
                      browse
                    </span>
                  </p>
                  <p className="mt-1.5 text-[12px] text-[var(--ink-muted)]">
                    Supports MP3, WAV, M4A, and most audio formats · Multiple files are queued automatically
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {selectedFiles.map((file) => (
                    <div
                      key={file.id}
                      className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 p-3.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                            <FileAudio className="h-4.5 w-4.5" />
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-[13.5px] font-medium text-[var(--ink-primary)]">
                              {file.filename}
                            </p>
                            <p className="font-mono-tabular mt-0.5 text-[11.5px] text-[var(--ink-muted)]">
                              {formatBytes(file.blob.size)}
                              {file.duration != null &&
                                ` · ${formatTime(file.duration)}`}
                            </p>
                          </div>
                        </div>
                        <button
                          onClick={() => removeFile(file.id)}
                          className="rounded-md p-1 text-[var(--ink-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
                          aria-label={`Remove ${file.filename}`}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                      {selectedFiles.length === 1 && (
                        <audio
                          src={file.previewUrl}
                          controls
                          className="mt-3 h-9 w-full"
                        />
                      )}
                    </div>
                  ))}

                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add more files
                    </button>
                    {selectedFiles.length > 1 && (
                      <button
                        type="button"
                        onClick={clearSelection}
                        className="text-[12px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                      >
                        Clear all
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col items-center py-6 text-center">
              {isRecording ? (
                <>
                  <div className="mb-3 flex items-center gap-2 text-[12px] font-medium text-[var(--accent)]">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--accent)]" />
                    Recording live
                  </div>
                  <div className="font-mono-tabular text-[34px] font-medium tracking-tight text-[var(--ink-primary)]">
                    {formatTime(recordSeconds)}
                  </div>
                  <canvas
                    ref={liveCanvasRef}
                    className="my-5 h-16 w-full max-w-md"
                  />
                  <button
                    onClick={stopRecording}
                    className="inline-flex items-center gap-2 rounded-full bg-[var(--ink-primary)] px-5 py-2.5 text-[13.5px] font-medium text-[var(--bg-surface)] shadow-sm transition-transform hover:scale-[1.02] active:scale-[0.98]"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    Stop Recording
                  </button>
                </>
              ) : selectedFiles.length > 0 ? (
                <div className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 p-4 text-left">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <Play className="h-4 w-4 text-[var(--accent)]" />
                      <span className="text-[13.5px] font-medium text-[var(--ink-primary)]">
                        {selectedFiles[0].filename}
                      </span>
                    </div>
                    <button
                      onClick={clearSelection}
                      className="text-[12px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                    >
                      Re-record
                    </button>
                  </div>
                  <audio
                    src={selectedFiles[0].previewUrl}
                    controls
                    className="mt-3 h-9 w-full"
                  />
                </div>
              ) : (
                <>
                  <button
                    onClick={startRecording}
                    className="group mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-[var(--accent)] text-white shadow-md transition-all hover:scale-105 hover:bg-[var(--accent-hover)] active:scale-95"
                    aria-label="Start microphone recording"
                  >
                    <Mic className="h-6 w-6" />
                  </button>
                  <p className="text-[14.5px] font-medium text-[var(--ink-primary)]">
                    Click to start recording
                  </p>
                  <p className="mt-1 text-[12.5px] text-[var(--ink-muted)]">
                    Capture meetings, lectures, or quick notes directly from your
                    microphone.
                  </p>
                  {recordError && (
                    <p className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-[12px] text-red-600 dark:text-red-400">
                      {recordError}
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {/* Transcription Settings */}
          <div className="mt-6 space-y-4 border-t border-[var(--border-hairline)] pt-5">
            {/* Prominent Model Selector Row */}
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--ink-secondary)]">
                  <Cpu className="h-3.5 w-3.5 text-[var(--ink-muted)]" />
                  Model
                </label>
                <a
                  href="https://huggingface.co/spaces/hf-audio/open_asr_leaderboard"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--accent)] hover:underline"
                >
                  Compare benchmarks
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <button
                type="button"
                onClick={onOpenModelPicker}
                className="group flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/65 px-3.5 py-2.5 text-left transition-all hover:border-[var(--accent)] hover:bg-[var(--bg-subtle)]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                      {activeModelDisplay}
                    </span>
                    {activePreset?.subtitle && (
                      <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-secondary)]">
                        {activePreset.subtitle}
                      </span>
                    )}
                    {activePreset ? (
                      activePreset.cached ? (
                        <span className="rounded bg-[var(--success-soft)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--success)]">
                          Ready
                        </span>
                      ) : (
                        <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--ink-muted)]">
                          Downloads once ({activePreset.size})
                        </span>
                      )
                    ) : (
                      <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--ink-muted)]">
                        Custom
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-[var(--ink-muted)]">
                    {activePreset?.description ??
                      "Determines transcription speed, accuracy, and device memory use."}
                  </p>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors group-hover:border-[var(--accent)] group-hover:text-[var(--accent)]">
                  Change
                  <ChevronRight className="h-3.5 w-3.5" />
                </span>
              </button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
            {/* Language */}
            <div>
              <label className="mb-1.5 flex items-center gap-1.5 text-[12px] font-medium text-[var(--ink-secondary)]">
                <Globe className="h-3.5 w-3.5 text-[var(--ink-muted)]" />
                Language
              </label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-[13px] text-[var(--ink-primary)] focus:border-[var(--accent)] focus:outline-none"
              >
                {langList.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[11px] text-[var(--ink-muted)]">
                Auto-detect works best for single-language recordings.
              </p>
            </div>

            {/* Transcript Mode */}
            <div>
              <label className="mb-1.5 flex items-center gap-1.5 text-[12px] font-medium text-[var(--ink-secondary)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--ink-muted)]" />
                Writing Style
              </label>
              <div
                className={`grid grid-cols-2 gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1 text-[12.5px] ${
                  !supportsTranscriptMode ? "opacity-50" : ""
                }`}
              >
                <button
                  type="button"
                  disabled={!supportsTranscriptMode}
                  onClick={() => setTranscriptMode("clean")}
                  className={`rounded-md py-1.5 font-medium transition-all ${
                    transcriptMode === "clean"
                      ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
                  }`}
                >
                  Polished
                </button>
                <button
                  type="button"
                  disabled={!supportsTranscriptMode}
                  onClick={() => setTranscriptMode("verbatim")}
                  className={`rounded-md py-1.5 font-medium transition-all ${
                    transcriptMode === "verbatim"
                      ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
                  }`}
                >
                  Word-for-word
                </button>
              </div>
              <p className="mt-1 text-[11px] text-[var(--ink-muted)]">
                {!supportsTranscriptMode
                  ? "Polished & word-for-word styles are available with Cohere Transcribe 2 models."
                  : transcriptMode === "clean"
                  ? "Removes filler words like “um” and “uh” for easier reading."
                  : "Keeps every pause, filler word, and repetition as spoken."}
              </p>
            </div>
            </div>
          </div>

          {/* Save Location */}
          <div className="mt-4">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--ink-secondary)]">
                <Folder className="h-3.5 w-3.5 text-[var(--ink-muted)]" />
                Save transcript to
              </label>
              {outputDir.trim() && outputDir.trim() !== defaultOutputDir && (
                <button
                  type="button"
                  onClick={() => onSaveDefaultOutputDir(outputDir.trim())}
                  className="text-[11.5px] font-medium text-[var(--accent)] hover:underline"
                >
                  Set as default
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={outputDir}
                onChange={(e) => setOutputDir(e.target.value)}
                placeholder="~/Documents/Transcripts"
                className="font-mono-tabular flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:bg-[var(--bg-surface)] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleBrowseFolder}
                disabled={browsingFolder}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[12.5px] font-medium text-[var(--ink-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                {browsingFolder ? "Opening…" : "Browse…"}
              </button>
            </div>
          </div>

          {/* Word timestamps toggle */}
          <div className="mt-4 flex items-center justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/55 px-3.5 py-2.5">
            <div className="flex items-center gap-2.5">
              <AudioWaveform className="h-4 w-4 text-[var(--accent)]" />
              <div>
                <p className="text-[13px] font-medium text-[var(--ink-primary)]">
                  Sync words with audio
                </p>
                <p className="text-[11.5px] text-[var(--ink-muted)]">
                  Click any word to jump straight to that moment in the recording
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={wordTimestamps}
              onClick={() => setWordTimestamps((v) => !v)}
              className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${
                wordTimestamps ? "bg-[var(--accent)]" : "bg-[var(--border-strong)]"
              }`}
            >
              <span
                className={`block h-4.5 w-4.5 translate-y-[3px] rounded-full bg-white shadow-xs transition-transform ${
                  wordTimestamps ? "translate-x-[19px]" : "translate-x-[3px]"
                }`}
              />
            </button>
          </div>

          {/* Submit */}
          <div className="mt-5 flex items-center justify-end gap-3">
            <button
              onClick={handleSubmit}
              disabled={selectedFiles.length === 0 || isRecording || isSubmitting}
              className={`inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-[14px] font-medium transition-all sm:w-auto ${
                selectedFiles.length === 0 || isRecording || isSubmitting
                  ? "cursor-not-allowed border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
                  : "bg-[var(--accent)] text-white shadow-sm hover:bg-[var(--accent-hover)] active:scale-[0.99]"
              }`}
            >
              <Sparkles className="h-4 w-4" />
              {isSubmitting
                ? "Starting…"
                : selectedFiles.length > 1
                ? `Start Transcribing (${selectedFiles.length} files)`
                : "Start Transcribing"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
