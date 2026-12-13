import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  AudioWaveform,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Cpu,
  Download,
  Edit3,
  FileText,
  Folder,
  Info,
  Loader2,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Type,
  X,
} from "lucide-react";
import { getExportUrl, pickFolder } from "../api";
import { Tooltip } from "./Tooltip";
import type {
  ExportFormat,
  LanguageOption,
  LibraryItem,
  ModelPreset,
  ReaderPrefs,
} from "../types";
import {
  estimateReadingMinutes,
  formatTime,
  splitIntoReadableParagraphs,
} from "../utils/format";

interface TranscriptWorkspaceProps {
  item: LibraryItem;
  languages: LanguageOption[];
  activeModelId: string;
  modelPresets: ModelPreset[];
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  prefs: ReaderPrefs;
  onChangePrefs: (next: ReaderPrefs) => void;
  onSeek: (seconds: number) => void;
  onSaveEdit: (patch: { text?: string; title?: string; outputDir?: string }) => Promise<void>;
  onOpenModelPicker: () => void;
  onCancelJob: (jobId: string) => Promise<void>;
  onRetranscribe: (options: {
    modelId: string;
    language: string;
    transcriptMode: "clean" | "verbatim";
    wordTimestamps: boolean;
  }) => Promise<void>;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
}

const EXPORT_OPTIONS: { format: ExportFormat; label: string; desc: string }[] = [
  { format: "txt", label: "Plain Text (.txt)", desc: "Simple text file" },
  { format: "md", label: "Formatted Notes (.md)", desc: "Great for Notion, Obsidian, or docs" },
  { format: "srt", label: "Video Subtitles (.srt)", desc: "Standard captions for video editors" },
  { format: "vtt", label: "Web Captions (.vtt)", desc: "Captions for web video players" },
  { format: "json", label: "Word Timings Data (.json)", desc: "Includes exact timing for every word" },
];

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function renderHighlightedText(text: string, query: string): React.ReactNode {
  if (!query.trim()) return text;
  const regex = new RegExp(`(${escapeRegExp(query.trim())})`, "gi");
  const parts = text.split(regex);
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark
        key={idx}
        data-search-match="true"
        className="rounded-xs bg-[#D94E2A]/22 px-0.5 text-[var(--ink-primary)] dark:bg-[#EE6340]/35"
      >
        {part}
      </mark>
    ) : (
      part
    )
  );
}

export function TranscriptWorkspace({
  item,
  languages,
  activeModelId,
  modelPresets,
  currentTime,
  duration,
  isPlaying,
  prefs,
  onChangePrefs,
  onSeek,
  onSaveEdit,
  onOpenModelPicker,
  onCancelJob,
  onRetranscribe,
  searchInputRef,
}: TranscriptWorkspaceProps) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(item.title);
  const [isEditingText, setIsEditingText] = useState(false);
  const [textDraft, setTextDraft] = useState(item.text ?? "");
  const [saving, setSaving] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [syncNoticeDismissed, setSyncNoticeDismissed] = useState(false);
  const [confirmWordSync, setConfirmWordSync] = useState(false);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [copied, setCopied] = useState(false);
  const [openMenu, setOpenMenu] = useState<
    null | "export" | "type" | "retranscribe" | "details"
  >(null);

  // Re-transcribe options
  const [rtLang, setRtLang] = useState(item.language || "auto");
  const [rtMode, setRtMode] = useState<"clean" | "verbatim">(
    item.transcriptMode || "clean"
  );
  const [rtTimestamps, setRtTimestamps] = useState(true);
  const [elapsedTick, setElapsedTick] = useState(0);
  const [displayedLiveText, setDisplayedLiveText] = useState("");
  const [followLiveScroll, setFollowLiveScroll] = useState(true);

  const contentRef = useRef<HTMLDivElement | null>(null);
  const activeSegmentRef = useRef<HTMLDivElement | null>(null);
  const targetLiveTextRef = useRef("");
  const displayedLenRef = useRef(0);
  const followLiveScrollRef = useRef(true);
  followLiveScrollRef.current = followLiveScroll;

  useEffect(() => {
    setTitleDraft(item.title);
    setTextDraft(item.text ?? "");
    setIsEditingText(false);
    setEditingTitle(false);
    setSearchQuery("");
    setSearchOpen(false);
    setActiveMatchIdx(0);
    setOpenMenu(null);
    setRtLang(item.language || "auto");
    setRtMode(item.transcriptMode || "clean");
  }, [item.id, item.text, item.title, item.language, item.transcriptMode]);

  useEffect(() => {
    displayedLenRef.current = 0;
    setDisplayedLiveText("");
    setFollowLiveScroll(true);
    setSyncNoticeDismissed(false);
    setConfirmWordSync(false);
  }, [item.id]);

  const isJobRunning =
    item.activeJob != null &&
    (item.activeJob.status === "queued" ||
      item.activeJob.status === "loading_model" ||
      item.activeJob.status === "transcribing");

  // Smooth word-by-word reveal for incoming live transcription chunks
  const rawPartialText = item.activeJob?.partialText ?? "";
  targetLiveTextRef.current = rawPartialText;

  useEffect(() => {
    if (!rawPartialText) {
      displayedLenRef.current = 0;
      setDisplayedLiveText("");
      return;
    }
    // If user just opened/refreshed a job that already has lots of text, jump close to the tail
    if (displayedLenRef.current === 0 && rawPartialText.length > 260) {
      const startFrom = Math.max(0, rawPartialText.length - 180);
      const boundary = rawPartialText.indexOf(" ", startFrom);
      displayedLenRef.current = boundary > 0 ? boundary : startFrom;
      setDisplayedLiveText(rawPartialText.slice(0, displayedLenRef.current));
    }

    let rafId = 0;
    let lastTs = 0;

    const tick = (ts: number) => {
      const target = targetLiveTextRef.current;
      if (displayedLenRef.current >= target.length) {
        if (displayedLenRef.current > target.length) {
          displayedLenRef.current = target.length;
          setDisplayedLiveText(target);
        }
        return;
      }

      if (ts - lastTs >= 24) {
        lastTs = ts;
        const remaining = target.length - displayedLenRef.current;
        // Adaptive reveal pace: silky when close, faster when catching up on a large chunk
        const stepChars =
          remaining > 600 ? 28 : remaining > 240 ? 14 : remaining > 80 ? 7 : 3;
        let nextLen = Math.min(target.length, displayedLenRef.current + stepChars);
        // Snap cleanly to the next word boundary so partial letters don't jitter
        if (nextLen < target.length) {
          const nextSpace = target.indexOf(" ", nextLen);
          if (nextSpace !== -1 && nextSpace - nextLen <= 10) {
            nextLen = nextSpace + 1;
          }
        }
        displayedLenRef.current = nextLen;
        setDisplayedLiveText(target.slice(0, nextLen));
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [rawPartialText]);

  useEffect(() => {
    if (!isJobRunning || !item.activeJob) return;
    const update = () => {
      setElapsedTick(Math.max(0, Math.floor(Date.now() / 1000 - item.activeJob!.startedAt)));
    };
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [isJobRunning, item.activeJob]);

  const paragraphs = useMemo(
    () => splitIntoReadableParagraphs(item.text ?? ""),
    [item.text]
  );

  const liveParagraphs = useMemo(
    () => splitIntoReadableParagraphs(displayedLiveText),
    [displayedLiveText]
  );

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f" && item.hasTranscript) {
        e.preventDefault();
        setSearchOpen(true);
        window.setTimeout(() => {
          searchInputRef.current?.focus({ preventScroll: true });
          searchInputRef.current?.select();
        }, 60);
      }
    };
    window.addEventListener("keydown", onGlobalKey);
    return () => window.removeEventListener("keydown", onGlobalKey);
  }, [item.hasTranscript, searchInputRef]);

  // Follow live streaming text automatically unless the user scrolled up
  useEffect(() => {
    if (
      !followLiveScrollRef.current ||
      !isJobRunning ||
      item.activeJob?.status !== "transcribing" ||
      !contentRef.current
    ) {
      return;
    }
    const el = contentRef.current;
    el.scrollTop = el.scrollHeight;
  }, [displayedLiveText, isJobRunning, item.activeJob?.status]);

  const handleContentScroll = () => {
    const el = contentRef.current;
    if (!el || !isJobRunning || item.activeJob?.status !== "transcribing") return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom > 72 && followLiveScrollRef.current) {
      setFollowLiveScroll(false);
    } else if (distanceFromBottom <= 36 && !followLiveScrollRef.current) {
      setFollowLiveScroll(true);
    }
  };

  const jumpToLatest = () => {
    setFollowLiveScroll(true);
    const el = contentRef.current;
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
  };

  const segments = item.segments ?? [];
  const hasSegments = segments.length > 0;
  const hasWordTimings = useMemo(
    () => segments.some((s) => Array.isArray(s.words) && s.words.length > 0),
    [segments]
  );
  const playbackStarted = isPlaying || currentTime > 0.05;

  // Count search matches
  const matchCount = useMemo(() => {
    const q = searchQuery.trim();
    if (!q || !item.text) return 0;
    const regex = new RegExp(escapeRegExp(q), "gi");
    return (item.text.match(regex) || []).length;
  }, [searchQuery, item.text]);

  useEffect(() => {
    setActiveMatchIdx(0);
    if (searchQuery.trim() && contentRef.current) {
      requestAnimationFrame(() => {
        const first = contentRef.current?.querySelector(
          "mark[data-search-match='true']"
        );
        first?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
  }, [searchQuery]);

  const jumpToMatch = (direction: 1 | -1) => {
    if (matchCount === 0 || !contentRef.current) return;
    const nextIdx = (activeMatchIdx + direction + matchCount) % matchCount;
    setActiveMatchIdx(nextIdx);
    const marks = contentRef.current.querySelectorAll("mark[data-search-match='true']");
    const target = marks[nextIdx];
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  // Find active segment for audio sync (only once playback starts or user seeks)
  const activeSegmentIndex = useMemo(() => {
    if (!hasSegments || !playbackStarted) return -1;
    return segments.findIndex(
      (seg) => currentTime >= seg.start && currentTime <= seg.end + 0.15
    );
  }, [hasSegments, playbackStarted, segments, currentTime]);

  useEffect(() => {
    if (prefs.autoScroll && activeSegmentIndex >= 0 && activeSegmentRef.current) {
      activeSegmentRef.current.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    }
  }, [activeSegmentIndex, prefs.autoScroll]);

  const handleCopy = async () => {
    if (!item.text) return;
    await navigator.clipboard.writeText(item.text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleSaveTitle = async () => {
    setEditingTitle(false);
    const cleaned = titleDraft.trim();
    if (cleaned && cleaned !== item.title) {
      await onSaveEdit({ title: cleaned });
    } else {
      setTitleDraft(item.title);
    }
  };

  const handleSaveText = async () => {
    setSaving(true);
    try {
      await onSaveEdit({ text: textDraft });
      setIsEditingText(false);
    } finally {
      setSaving(false);
    }
  };

  const fontSizeClass =
    prefs.fontSize === "sm"
      ? "text-[14.5px] leading-[1.75]"
      : prefs.fontSize === "lg"
      ? "text-[18.5px] leading-[1.82]"
      : "text-[16.5px] leading-[1.8]";

  const fontFamilyClass =
    prefs.fontFamily === "serif" ? "font-editorial" : "font-sans";

  const displayDuration = duration > 0 ? duration : item.duration;

  const formatModelName = (modelId: string | undefined): string | null => {
    if (!modelId) return null;
    const preset = modelPresets.find((p) => p.id === modelId);
    return preset?.name ?? modelId.split("/").pop() ?? modelId;
  };

  const usedModelName = formatModelName(item.modelId);
  const jobModelName = formatModelName(item.activeJob?.modelId);
  const activeModelName = formatModelName(activeModelId) ?? activeModelId;

  const handleMoveFolder = async () => {
    const currentDir = item.savedPath
      ? item.savedPath.replace(/\\/g, "/").split("/").slice(0, -1).join("/")
      : undefined;
    try {
      const picked = await pickFolder(currentDir);
      if (picked) {
        await onSaveEdit({ outputDir: picked });
      }
    } catch {
      // ignore cancelled picker
    }
  };

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onClick={() => {
        if (openMenu) setOpenMenu(null);
      }}
    >
      {/* Top Studio Header */}
      <header className="relative z-30 shrink-0 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 px-4 py-3 backdrop-blur-md sm:px-8">
        <div className="mx-auto flex max-w-4xl flex-col">
          {/* Row 1: Title + Quiet Subtitle | Ghost Toolbar + Export */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              {editingTitle ? (
                <input
                  autoFocus
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={handleSaveTitle}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleSaveTitle();
                    if (e.key === "Escape") {
                      setTitleDraft(item.title);
                      setEditingTitle(false);
                    }
                  }}
                  className="w-full max-w-md rounded-md border border-[var(--accent)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[18px] font-semibold text-[var(--ink-primary)] focus:outline-none"
                />
              ) : (
                <button
                  onClick={() => setEditingTitle(true)}
                  className="group flex max-w-full items-center gap-2 text-left"
                  title="Click to rename"
                >
                  <h1 className="truncate text-[18px] font-semibold tracking-tight text-[var(--ink-primary)]">
                    {item.title}
                  </h1>
                  <Edit3 className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)] opacity-0 transition-opacity group-hover:opacity-100" />
                </button>
              )}

              {/* Focused, scannable subtitle (full details live in the Info popover) */}
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[var(--ink-muted)]">
                {item.wordCount > 0 && (
                  <>
                    <span>{item.wordCount.toLocaleString()} words</span>
                    <span className="opacity-40">·</span>
                    <span>{estimateReadingMinutes(item.wordCount)} min read</span>
                  </>
                )}
                {item.hasTranscript && usedModelName && (
                  <>
                    {item.wordCount > 0 && <span className="opacity-40">·</span>}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenu(openMenu === "details" ? null : "details");
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink-secondary)] transition-colors hover:text-[var(--ink-primary)]"
                    >
                      <Cpu className="h-3 w-3 text-[var(--ink-muted)]" />
                      {usedModelName}
                    </button>
                  </>
                )}
                {hasWordTimings && (
                  <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--success)]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--success)]" />
                    Synced
                  </span>
                )}
              </div>
            </div>

            {/* Quiet Ghost Action Toolbar */}
            <div
              className="flex items-center gap-0.5"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Search toggle */}
              {item.hasTranscript && !isEditingText && (
                <Tooltip label="Find in transcript (⌘F)">
                  <button
                    onClick={() => {
                      const next = !searchOpen;
                      setSearchOpen(next);
                      if (next) {
                        window.setTimeout(
                          () => searchInputRef.current?.focus({ preventScroll: true }),
                          60
                        );
                      } else {
                        setSearchQuery("");
                      }
                    }}
                    className={`rounded-lg p-2 transition-colors ${
                      searchOpen || searchQuery
                        ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                    }`}
                    aria-label="Find in transcript"
                  >
                    <Search className="h-4 w-4" />
                  </button>
                </Tooltip>
              )}

              {/* Edit / Save */}
              {item.hasTranscript && !isJobRunning && (
                isEditingText ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => {
                        setTextDraft(item.text ?? "");
                        setIsEditingText(false);
                      }}
                      className="rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 text-[12.5px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={handleSaveText}
                      disabled={saving}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[12.5px] font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {saving ? "Saving…" : "Save"}
                    </button>
                  </div>
                ) : (
                  <Tooltip label="Edit transcript text">
                    <button
                      onClick={() => setIsEditingText(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Edit</span>
                    </button>
                  </Tooltip>
                )
              )}

              {/* Copy */}
              {item.hasTranscript && !isEditingText && (
                <Tooltip label="Copy full transcript">
                  <button
                    onClick={handleCopy}
                    className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[var(--success)]" />
                        <span className="hidden text-[var(--success)] sm:inline">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">Copy</span>
                      </>
                    )}
                  </button>
                </Tooltip>
              )}

              {/* Reader Typography Popover */}
              {item.hasTranscript && !isEditingText && (
                <div className="relative">
                  <Tooltip label="Text font, size & timestamps">
                    <button
                      onClick={() =>
                        setOpenMenu(openMenu === "type" ? null : "type")
                      }
                      className={`rounded-lg p-2 transition-colors ${
                        openMenu === "type"
                          ? "bg-[var(--bg-subtle)] text-[var(--ink-primary)]"
                          : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                      }`}
                      aria-label="Reading preferences"
                    >
                      <Type className="h-4 w-4" />
                    </button>
                  </Tooltip>
                  {openMenu === "type" && (
                    <div className="absolute right-0 z-50 mt-1.5 w-60 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3.5 shadow-xl">
                      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                        Typography
                      </p>
                      <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg bg-[var(--bg-subtle)] p-1 text-[12px]">
                        <button
                          onClick={() =>
                            onChangePrefs({ ...prefs, fontFamily: "serif" })
                          }
                          className={`font-editorial rounded-md py-1 font-medium ${
                            prefs.fontFamily === "serif"
                              ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
                              : "text-[var(--ink-muted)]"
                          }`}
                        >
                          Serif
                        </button>
                        <button
                          onClick={() =>
                            onChangePrefs({ ...prefs, fontFamily: "sans" })
                          }
                          className={`rounded-md py-1 font-medium ${
                            prefs.fontFamily === "sans"
                              ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
                              : "text-[var(--ink-muted)]"
                          }`}
                        >
                          Sans
                        </button>
                      </div>

                      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                        Text Size
                      </p>
                      <div className="mb-3 grid grid-cols-3 gap-1 rounded-lg bg-[var(--bg-subtle)] p-1 text-[12px]">
                        {(["sm", "md", "lg"] as const).map((sz) => (
                          <button
                            key={sz}
                            onClick={() =>
                              onChangePrefs({ ...prefs, fontSize: sz })
                            }
                            className={`rounded-md py-1 font-medium uppercase ${
                              prefs.fontSize === sz
                                ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
                                : "text-[var(--ink-muted)]"
                            }`}
                          >
                            {sz}
                          </button>
                        ))}
                      </div>

                      {hasSegments && (
                        <div className="space-y-2 border-t border-[var(--border-hairline)] pt-2.5 text-[12.5px]">
                          <label className="flex cursor-pointer items-center justify-between">
                            <span className="text-[var(--ink-secondary)]">
                              Show timestamps
                            </span>
                            <input
                              type="checkbox"
                              checked={prefs.showTimestamps}
                              onChange={(e) =>
                                onChangePrefs({
                                  ...prefs,
                                  showTimestamps: e.target.checked,
                                })
                              }
                              className="accent-[var(--accent)]"
                            />
                          </label>
                          <label className="flex cursor-pointer items-center justify-between">
                            <span className="text-[var(--ink-secondary)]">
                              Auto-scroll audio
                            </span>
                            <input
                              type="checkbox"
                              checked={prefs.autoScroll}
                              onChange={(e) =>
                                onChangePrefs({
                                  ...prefs,
                                  autoScroll: e.target.checked,
                                })
                              }
                              className="accent-[var(--accent)]"
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Re-transcribe popover */}
              {item.audioUrl && !isJobRunning && (
                <div className="relative">
                  <Tooltip label="Transcribe again with new settings">
                    <button
                      onClick={() =>
                        setOpenMenu(
                          openMenu === "retranscribe" ? null : "retranscribe"
                        )
                      }
                      className={`rounded-lg p-2 transition-colors ${
                        openMenu === "retranscribe"
                          ? "bg-[var(--bg-subtle)] text-[var(--ink-primary)]"
                          : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                      }`}
                      aria-label="Transcribe again"
                    >
                      <RefreshCw className="h-4 w-4" />
                    </button>
                  </Tooltip>
                  {openMenu === "retranscribe" && (
                    <div className="absolute right-0 z-50 mt-1.5 w-72 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 shadow-xl">
                      <p className="text-[13px] font-semibold text-[var(--ink-primary)]">
                        Transcribe Again
                      </p>
                      <div className="mt-1.5 flex items-center justify-between gap-2 rounded-md bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[12px]">
                        <span className="truncate font-medium text-[var(--ink-primary)]">
                          {activeModelName}
                        </span>
                        <button
                          onClick={() => {
                            setOpenMenu(null);
                            onOpenModelPicker();
                          }}
                          className="shrink-0 font-medium text-[var(--accent)] hover:underline"
                        >
                          Change
                        </button>
                      </div>

                      <div className="mt-3 space-y-3">
                        <div>
                          <label className="mb-1 block text-[11.5px] font-medium text-[var(--ink-secondary)]">
                            Language
                          </label>
                          <select
                            value={rtLang}
                            onChange={(e) => setRtLang(e.target.value)}
                            className="w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[12.5px] text-[var(--ink-primary)]"
                          >
                            {languages.map((l) => (
                              <option key={l.code} value={l.code}>
                                {l.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="mb-1 block text-[11.5px] font-medium text-[var(--ink-secondary)]">
                            Writing Style
                          </label>
                          <div className="grid grid-cols-2 gap-1 rounded-md bg-[var(--bg-subtle)] p-0.5 text-[12px]">
                            {(
                              [
                                ["clean", "Polished"],
                                ["verbatim", "Word-for-word"],
                              ] as const
                            ).map(([m, label]) => (
                              <button
                                key={m}
                                onClick={() => setRtMode(m)}
                                className={`rounded py-1 font-medium ${
                                  rtMode === m
                                    ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
                                    : "text-[var(--ink-muted)]"
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <label className="flex cursor-pointer items-center justify-between text-[12px]">
                          <span className="text-[var(--ink-secondary)]">
                            Sync words with audio
                          </span>
                          <input
                            type="checkbox"
                            checked={rtTimestamps}
                            onChange={(e) => setRtTimestamps(e.target.checked)}
                            className="accent-[var(--accent)]"
                          />
                        </label>

                        <button
                          onClick={async () => {
                            setOpenMenu(null);
                            await onRetranscribe({
                              modelId: activeModelId,
                              language: rtLang,
                              transcriptMode: rtMode,
                              wordTimestamps: rtTimestamps,
                            });
                          }}
                          className="w-full rounded-lg bg-[var(--accent)] py-2 text-[12.5px] font-medium text-white hover:bg-[var(--accent-hover)]"
                        >
                          Start Transcribing
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Recording Details Popover */}
              {item.hasTranscript && (
                <div className="relative">
                  <Tooltip label="Recording details & save folder">
                    <button
                      onClick={() =>
                        setOpenMenu(openMenu === "details" ? null : "details")
                      }
                      className={`rounded-lg p-2 transition-colors ${
                        openMenu === "details"
                          ? "bg-[var(--bg-subtle)] text-[var(--ink-primary)]"
                          : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                      }`}
                      aria-label="Recording details"
                    >
                      <Info className="h-4 w-4" />
                    </button>
                  </Tooltip>
                  {openMenu === "details" && (
                    <div className="absolute right-0 z-50 mt-1.5 w-76 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 shadow-xl">
                      <p className="text-[13px] font-semibold text-[var(--ink-primary)]">
                        Recording Details
                      </p>
                      <dl className="mt-3 space-y-2 text-[12px]">
                        <div className="flex items-center justify-between gap-3">
                          <dt className="text-[var(--ink-muted)]">Model</dt>
                          <dd className="truncate font-medium text-[var(--ink-primary)]">
                            {usedModelName ?? "—"}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <dt className="text-[var(--ink-muted)]">Writing style</dt>
                          <dd className="font-medium text-[var(--ink-primary)]">
                            {item.transcriptMode === "verbatim"
                              ? "Word-for-word"
                              : "Polished"}
                          </dd>
                        </div>
                        {displayDuration != null && (
                          <div className="flex items-center justify-between gap-3">
                            <dt className="text-[var(--ink-muted)]">Duration</dt>
                            <dd className="font-mono-tabular font-medium text-[var(--ink-primary)]">
                              {formatTime(displayDuration)}
                            </dd>
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-3">
                          <dt className="text-[var(--ink-muted)]">Length</dt>
                          <dd className="font-medium text-[var(--ink-primary)]">
                            {item.wordCount.toLocaleString()} words · ~
                            {estimateReadingMinutes(item.wordCount)} min read
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <dt className="text-[var(--ink-muted)]">Audio sync</dt>
                          <dd className="font-medium text-[var(--ink-primary)]">
                            {hasWordTimings
                              ? "Word-by-word"
                              : hasSegments
                              ? "By section"
                              : "Not synced"}
                          </dd>
                        </div>
                      </dl>

                      {item.savedPath && (
                        <div className="mt-3 border-t border-[var(--border-hairline)] pt-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--ink-secondary)]">
                              <Folder className="h-3.5 w-3.5 text-[var(--ink-muted)]" />
                              Saved location
                            </span>
                            <button
                              type="button"
                              onClick={async () => {
                                setOpenMenu(null);
                                await handleMoveFolder();
                              }}
                              className="text-[11.5px] font-medium text-[var(--accent)] hover:underline"
                            >
                              Move…
                            </button>
                          </div>
                          <p className="font-mono-tabular mt-1 break-words rounded-md bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[11px] text-[var(--ink-secondary)]">
                            {item.savedPath}
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Subtle divider before Export */}
              {item.hasTranscript && (
                <span className="mx-1.5 h-4 w-px bg-[var(--border-hairline)]" />
              )}

              {/* Export dropdown */}
              {item.hasTranscript && (
                <div className="relative">
                  <Tooltip label="Download transcript or subtitles" align="right">
                    <button
                      onClick={() =>
                        setOpenMenu(openMenu === "export" ? null : "export")
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--ink-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Export</span>
                    </button>
                  </Tooltip>
                  {openMenu === "export" && (
                    <div className="absolute right-0 z-50 mt-1.5 w-60 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5 shadow-xl">
                      {EXPORT_OPTIONS.map((opt) => (
                        <a
                          key={opt.format}
                          href={getExportUrl(item.id, opt.format)}
                          download
                          onClick={() => setOpenMenu(null)}
                          className="flex flex-col rounded-lg px-3 py-2 transition-colors hover:bg-[var(--bg-subtle)]"
                        >
                          <span className="text-[12.5px] font-medium text-[var(--ink-primary)]">
                            {opt.label}
                          </span>
                          <span className="text-[11px] text-[var(--ink-muted)]">
                            {opt.desc}
                          </span>
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Row 2: Smooth spring-eased Search bar (opens on 🔍 or ⌘F) */}
          {item.hasTranscript && !isEditingText && (
            <div
              className={`grid transition-[grid-template-rows,opacity] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                searchOpen || searchQuery
                  ? "grid-rows-[1fr] opacity-100"
                  : "pointer-events-none grid-rows-[0fr] opacity-0"
              }`}
              aria-hidden={!(searchOpen || searchQuery)}
            >
              <div className="overflow-hidden">
                <div
                  className={`pt-2.5 pb-0.5 transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    searchOpen || searchQuery
                      ? "translate-y-0 scale-100"
                      : "-translate-y-2 scale-[0.985]"
                  }`}
                >
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      tabIndex={searchOpen || searchQuery ? 0 : -1}
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          jumpToMatch(e.shiftKey ? -1 : 1);
                        } else if (e.key === "Escape") {
                          setSearchQuery("");
                          setSearchOpen(false);
                        }
                      }}
                      placeholder="Find in transcript…"
                      className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/75 py-2 pr-28 pl-9 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] transition-all duration-150 focus:border-[var(--accent)] focus:bg-[var(--bg-surface)] focus:ring-2 focus:ring-[var(--accent)]/15 focus:outline-none"
                    />
                    <div className="absolute top-1/2 right-2 flex -translate-y-1/2 items-center gap-0.5">
                      {searchQuery ? (
                        <>
                          <span className="font-mono-tabular mr-1 text-[11px] text-[var(--ink-muted)]">
                            {matchCount > 0
                              ? `${activeMatchIdx + 1}/${matchCount}`
                              : "0/0"}
                          </span>
                          <button
                            onClick={() => jumpToMatch(-1)}
                            disabled={matchCount === 0}
                            className="rounded-md p-1 text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-30"
                            aria-label="Previous match"
                          >
                            <ChevronUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => jumpToMatch(1)}
                            disabled={matchCount === 0}
                            className="rounded-md p-1 text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-30"
                            aria-label="Next match"
                          >
                            <ChevronDown className="h-3.5 w-3.5" />
                          </button>
                        </>
                      ) : (
                        <span className="font-mono-tabular mr-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--ink-muted)]">
                          Esc
                        </span>
                      )}
                      <button
                        onClick={() => {
                          setSearchQuery("");
                          setSearchOpen(false);
                        }}
                        className="rounded-md p-1 text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                        aria-label="Close find"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Persistent Pinned Transcription Progress Strip */}
      {isJobRunning && item.activeJob && (
        <div className="shrink-0 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 px-4 py-2.5 backdrop-blur-md sm:px-8">
          <div className="mx-auto flex max-w-4xl items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3">
              {item.activeJob.status === "queued" ? (
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-[var(--accent)]">
                  <Clock className="h-3.5 w-3.5" />
                </div>
              ) : (
                <div className="flex h-7 w-7 shrink-0 items-center justify-center gap-[2.5px] rounded-lg bg-[var(--accent-soft)] px-1.5">
                  {[0, 0.15, 0.3, 0.45].map((delay, idx) => (
                    <span
                      key={idx}
                      className="animate-wave-bar h-3.5 w-[2.5px] rounded-full bg-[var(--accent)]"
                      style={{ animationDelay: `${delay}s` }}
                    />
                  ))}
                </div>
              )}

              <div className="min-w-0">
                <p className="truncate text-[13px] font-medium text-[var(--ink-primary)]">
                  {item.activeJob.stageMessage}
                </p>
                <p className="font-mono-tabular text-[11px] text-[var(--ink-muted)]">
                  {item.activeJob.status === "queued"
                    ? `Starts automatically when the current recording finishes${
                        jobModelName ? ` · ${jobModelName}` : ""
                      }`
                    : `Elapsed ${formatTime(elapsedTick)}${
                        jobModelName ? ` · ${jobModelName}` : ""
                      } · ${
                        item.activeJob.transcriptMode === "verbatim"
                          ? "Word-for-word"
                          : "Polished"
                      }`}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-3">
              {item.activeJob.status === "queued" ? (
                <button
                  onClick={() => onCancelJob(item.activeJob!.id)}
                  className="rounded-lg border border-[var(--border-hairline)] px-2.5 py-1 text-[12px] font-medium text-[var(--ink-secondary)] hover:border-red-500/40 hover:text-red-600"
                >
                  Cancel
                </button>
              ) : (
                <>
                  <span className="font-mono-tabular text-[12px] font-medium text-[var(--accent)]">
                    {Math.max(5, Math.min(99, Math.round(item.activeJob.progress * 100)))}%
                  </span>
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                </>
              )}
            </div>
          </div>

          {item.activeJob.status !== "queued" && (
            <div className="mx-auto mt-2 h-1 max-w-4xl overflow-hidden rounded-full bg-[var(--bg-subtle)]">
              <div
                className="h-full rounded-full bg-[var(--accent)] transition-all duration-700 ease-out"
                style={{
                  width: `${Math.max(8, Math.round(item.activeJob.progress * 100))}%`,
                }}
              />
            </div>
          )}
        </div>
      )}

      {/* Main Scrollable Transcript Canvas */}
      <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={contentRef}
        onScroll={handleContentScroll}
        className="flex-1 overflow-y-auto px-4 py-6 sm:px-8 sm:py-9"
      >
        <div className="mx-auto max-w-3xl">
          {/* Live streaming transcript preview while transcribing */}
          {isJobRunning &&
            item.activeJob?.status === "transcribing" &&
            liveParagraphs.length > 0 && (
              <article className="mb-6 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-6 shadow-xs sm:px-10 sm:py-8">
                <div className="mb-4 flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
                  <div className="flex items-center gap-2 text-[12px] font-medium text-[var(--accent)]">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--accent)]" />
                    Live transcript preview
                  </div>
                  <span className="font-mono-tabular text-[11.5px] text-[var(--ink-muted)]">
                    {(item.activeJob.partialText ?? "")
                      .trim()
                      .split(/\s+/)
                      .filter(Boolean)
                      .length.toLocaleString()}{" "}
                    words so far
                  </span>
                </div>
                <div
                  className={`space-y-4 text-[var(--ink-primary)] ${fontFamilyClass} ${fontSizeClass}`}
                >
                  {liveParagraphs.map((para, idx) => (
                    <p key={idx} className="text-pretty">
                      {para}
                      {idx === liveParagraphs.length - 1 && (
                        <span className="ml-1 inline-block h-[1em] w-[2px] animate-pulse bg-[var(--accent)] align-middle" />
                      )}
                    </p>
                  ))}
                </div>
              </article>
            )}

          {/* Job error banner */}
          {item.activeJob?.status === "error" && (
            <div className="mb-6 flex items-start gap-3 rounded-xl border border-red-500/30 bg-red-500/8 p-4">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
              <div className="flex-1 text-[13px]">
                <p className="font-medium text-red-700 dark:text-red-300">
                  Transcription could not complete
                </p>
                <p className="mt-1 font-mono-tabular text-[12px] text-red-600/90 dark:text-red-300/80">
                  {item.activeJob.error}
                </p>
              </div>
            </div>
          )}

          {/* No transcript yet (audio-only item) */}
          {!item.hasTranscript ? (
            !isJobRunning && (
              <div className="mt-8 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-center shadow-xs">
                <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  <FileText className="h-6 w-6" />
                </div>
                <h2 className="text-[17px] font-semibold text-[var(--ink-primary)]">
                  Ready to transcribe
                </h2>
                <p className="mx-auto mt-1.5 max-w-md text-[13.5px] text-[var(--ink-secondary)]">
                  This recording hasn&apos;t been transcribed yet. Click below to
                  turn it into searchable, audio-synced text on your device.
                </p>
                <button
                  onClick={() =>
                    onRetranscribe({
                      modelId: activeModelId,
                      language: "auto",
                      transcriptMode: "clean",
                      wordTimestamps: true,
                    })
                  }
                  className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-[13.5px] font-medium text-white shadow-sm hover:bg-[var(--accent-hover)]"
                >
                  <Sparkles className="h-4 w-4" />
                  Transcribe Now
                </button>
              </div>
            )
          ) : isEditingText ? (
            /* Inline Editor */
            <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-xs">
              <textarea
                value={textDraft}
                onChange={(e) => setTextDraft(e.target.value)}
                rows={22}
                className={`w-full resize-y bg-transparent text-[var(--ink-primary)] focus:outline-none ${fontFamilyClass} ${fontSizeClass}`}
                placeholder="Edit transcript…"
              />
              <div className="mt-3 flex items-center justify-between border-t border-[var(--border-hairline)] pt-3 text-[12px] text-[var(--ink-muted)]">
                <span className="font-mono-tabular">
                  {textDraft.trim() ? textDraft.trim().split(/\s+/).length.toLocaleString() : 0} words
                </span>
                <span>Changes save automatically to your library</span>
              </div>
            </div>
          ) : hasSegments ? (
            /* Rich Timestamped & Word-Synced Transcript */
            <div className="space-y-4">
              {item.audioUrl &&
                !isJobRunning &&
                !hasWordTimings &&
                !syncNoticeDismissed && (
                  <div className="mb-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 shadow-xs">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                          <AudioWaveform className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                            Word-by-word sync is off
                          </p>
                          <p className="mt-0.5 text-[12.5px] leading-relaxed text-[var(--ink-secondary)]">
                            Only section timestamps are clickable right now. Enabling word sync will re-transcribe this audio and replace any manual edits.
                          </p>
                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            {confirmWordSync ? (
                              <>
                                <button
                                  onClick={() => {
                                    setConfirmWordSync(false);
                                    onRetranscribe({
                                      modelId: activeModelId,
                                      language: item.language || "auto",
                                      transcriptMode: item.transcriptMode || "clean",
                                      wordTimestamps: true,
                                    });
                                  }}
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[12px] font-medium text-white shadow-xs transition-colors hover:bg-[var(--accent-hover)]"
                                >
                                  Confirm &amp; re-transcribe
                                </button>
                                <button
                                  onClick={() => setConfirmWordSync(false)}
                                  className="rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  onClick={() => setConfirmWordSync(true)}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 py-1.5 text-[12px] font-medium text-[var(--ink-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                                >
                                  Enable word sync
                                  <ArrowRight className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={onOpenModelPicker}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[12px] text-[var(--ink-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]"
                                >
                                  <Cpu className="h-3.5 w-3.5 text-[var(--ink-muted)]" />
                                  <span>{activeModelName}</span>
                                  <span className="font-medium text-[var(--accent)]">Change</span>
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                      <button
                        onClick={() => setSyncNoticeDismissed(true)}
                        className="shrink-0 rounded-md p-1 text-[var(--ink-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                        aria-label="Dismiss notice"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                )}
              {segments.map((seg, segIdx) => {
                const isActiveSeg = segIdx === activeSegmentIndex;
                const words = seg.words ?? [];

                return (
                  <div
                    key={`${seg.start}-${segIdx}`}
                    ref={isActiveSeg ? activeSegmentRef : null}
                    className={`group flex gap-4 rounded-xl border-l-2 px-4 py-3 transition-all ${
                      isActiveSeg
                        ? "border-l-[var(--accent)] bg-[var(--bg-surface)] shadow-xs"
                        : "border-l-transparent hover:bg-[var(--bg-surface)]/65"
                    }`}
                  >
                    {prefs.showTimestamps && (
                      <button
                        onClick={() => onSeek(seg.start)}
                        className={`font-mono-tabular mt-1 h-fit shrink-0 rounded px-1.5 py-0.5 text-[11.5px] transition-colors ${
                          isActiveSeg
                            ? "bg-[var(--accent)] text-white"
                            : "text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                        }`}
                        title={`Jump to ${formatTime(seg.start)}`}
                      >
                        {formatTime(seg.start)}
                      </button>
                    )}

                    <p
                      className={`flex-1 text-[var(--ink-primary)] ${fontFamilyClass} ${fontSizeClass}`}
                    >
                      {words.length > 0 && !searchQuery.trim()
                        ? words.map((w, wIdx) => {
                            const isActiveWord =
                              playbackStarted &&
                              currentTime >= w.start &&
                              currentTime <= w.end + 0.08;
                            return (
                              <span
                                key={`${w.start}-${wIdx}`}
                                onClick={() => onSeek(w.start)}
                                className={`cursor-pointer rounded-xs px-[1px] transition-colors ${
                                  isActiveWord
                                    ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                                    : "hover:bg-[var(--bg-subtle)]"
                                }`}
                              >
                                {w.word}{" "}
                              </span>
                            );
                          })
                        : renderHighlightedText(seg.text, searchQuery)}
                    </p>
                  </div>
                );
              })}
            </div>
          ) : (
            /* Plain .txt Editorial Reading View */
            <div>
              {item.audioUrl && !isJobRunning && !syncNoticeDismissed && (
                <div className="mb-5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 shadow-xs">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                        <AudioWaveform className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                          Not synced with audio yet
                        </p>
                        <p className="mt-0.5 text-[12.5px] leading-relaxed text-[var(--ink-secondary)]">
                          Syncing lets you click any word to jump straight to that moment. This will re-transcribe the audio and replace any manual edits.
                        </p>
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          {confirmWordSync ? (
                            <>
                              <button
                                onClick={() => {
                                  setConfirmWordSync(false);
                                  onRetranscribe({
                                    modelId: activeModelId,
                                    language: item.language || "auto",
                                    transcriptMode: item.transcriptMode || "clean",
                                    wordTimestamps: true,
                                  });
                                }}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[12px] font-medium text-white shadow-xs transition-colors hover:bg-[var(--accent-hover)]"
                              >
                                Confirm &amp; re-transcribe
                              </button>
                              <button
                                onClick={() => setConfirmWordSync(false)}
                                className="rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                onClick={() => setConfirmWordSync(true)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 py-1.5 text-[12px] font-medium text-[var(--ink-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                              >
                                Sync with audio
                                <ArrowRight className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={onOpenModelPicker}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[12px] text-[var(--ink-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]"
                              >
                                <Cpu className="h-3.5 w-3.5 text-[var(--ink-muted)]" />
                                <span>{activeModelName}</span>
                                <span className="font-medium text-[var(--accent)]">Change</span>
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => setSyncNoticeDismissed(true)}
                      className="shrink-0 rounded-md p-1 text-[var(--ink-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                      aria-label="Dismiss notice"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}

              <article className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-7 shadow-xs sm:px-10 sm:py-10">
                <div
                  className={`space-y-5 text-[var(--ink-primary)] ${fontFamilyClass} ${fontSizeClass}`}
                >
                  {paragraphs.map((para, idx) => (
                    <p key={idx} className="text-pretty">
                      {renderHighlightedText(para, searchQuery)}
                    </p>
                  ))}
                </div>
              </article>
            </div>
          )}
        </div>
      </div>

      {/* Floating "Jump to latest" pill when user scrolls up during live transcription */}
      {isJobRunning &&
        item.activeJob?.status === "transcribing" &&
        liveParagraphs.length > 0 &&
        !followLiveScroll && (
          <div className="pointer-events-none absolute right-0 bottom-4 left-0 z-20 flex justify-center">
            <button
              onClick={jumpToLatest}
              className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--ink-primary)] px-3.5 py-1.5 text-[12.5px] font-medium text-[var(--bg-surface)] shadow-lg transition-transform hover:scale-[1.03] active:scale-[0.98]"
            >
              <ArrowDown className="h-3.5 w-3.5" />
              Jump to latest
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
