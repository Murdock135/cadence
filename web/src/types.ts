export interface TranscriptWord {
  word: string;
  start: number;
  end: number;
}

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
  words?: TranscriptWord[];
}

export interface TranscriptionJob {
  id: string;
  itemId: string;
  audioFilename: string;
  modelId: string;
  outputDir?: string | null;
  language: string;
  transcriptMode: "clean" | "verbatim";
  wordTimestamps: boolean;
  status:
    | "queued"
    | "loading_model"
    | "transcribing"
    | "completed"
    | "error"
    | "cancelled";
  stageMessage: string;
  queuePosition?: number | null;
  startedAt: number;
  finishedAt: number | null;
  error: string | null;
  progress: number;
  partialText?: string;
  chunksCompleted?: number;
}

export interface LibraryItem {
  id: string;
  title: string;
  audioFilename: string | null;
  audioUrl: string | null;
  audioSize: number | null;
  hasTranscript: boolean;
  hasTimestamps: boolean;
  wordCount: number;
  duration: number | null;
  language: string;
  transcriptMode: "clean" | "verbatim";
  updatedAt: number;
  preview: string;
  activeJob: TranscriptionJob | null;
  text?: string;
  segments?: TranscriptSegment[];
  elapsedSeconds?: number | null;
  modelId?: string;
  savedPath?: string | null;
}

export interface LanguageOption {
  code: string;
  label: string;
}

export interface RuntimeInfo {
  backend: "mlx" | "faster-whisper" | "unavailable";
  device: "metal" | "cuda" | "cpu" | "none";
  label: string;
  platform: string;
}

export interface ModelPreset {
  id: string;
  name: string;
  subtitle?: string;
  size: string;
  description: string;
  supportsTranscriptMode: boolean;
  supportsWordTimestamps: boolean;
  languageScope: string;
  backend?: string;
  recommended: boolean;
  cached: boolean;
}

export interface StudioStatus {
  modelId: string;
  loadedModelId: string | null;
  modelStatus: "idle" | "loading" | "ready" | "unavailable";
  modelError: string | null;
  runtime: RuntimeInfo;
  modelPresets: ModelPreset[];
  languages: LanguageOption[];
  audioDir: string;
  outputDir: string;
  defaultOutputDir: string;
  activeJobs: TranscriptionJob[];
}

export interface ReaderPrefs {
  fontFamily: "serif" | "sans";
  fontSize: "sm" | "md" | "lg";
  showTimestamps: boolean;
  autoScroll: boolean;
}

export type ExportFormat = "txt" | "md" | "srt" | "vtt" | "json";
