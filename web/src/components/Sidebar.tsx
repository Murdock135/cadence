import { useMemo, useState } from "react";
import {
  AudioLines,
  CheckCircle2,
  ChevronsUpDown,
  Clock,
  Cpu,
  FileAudio,
  Folder,
  Loader2,
  Moon,
  Plus,
  Search,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import type { LibraryItem, StudioStatus } from "../types";
import { formatBytes, formatRelativeDate, formatTime } from "../utils/format";

interface SidebarProps {
  items: LibraryItem[];
  selectedId: string | null;
  isNewSession: boolean;
  status: StudioStatus | null;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onSelectItem: (id: string) => void;
  onNewSession: () => void;
  onDeleteItem: (id: string) => void;
  onOpenModelPicker: () => void;
  onOpenFolderSettings: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  items,
  selectedId,
  isNewSession,
  status,
  darkMode,
  onToggleDarkMode,
  onSelectItem,
  onNewSession,
  onDeleteItem,
  onOpenModelPicker,
  onOpenFolderSettings,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "transcribed" | "pending">("all");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (filter === "transcribed" && !item.hasTranscript) return false;
      if (filter === "pending" && item.hasTranscript) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        (item.audioFilename?.toLowerCase().includes(q) ?? false) ||
        item.preview.toLowerCase().includes(q)
      );
    });
  }, [items, query, filter]);

  const activePreset = status?.modelPresets?.find(
    (p) => p.id === status?.modelId
  );
  const modelDisplayName =
    activePreset?.name ??
    status?.modelId?.split("/").pop() ??
    "Balanced";

  const sidebarContent = (
    <aside className="flex h-full w-[288px] flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)] select-none">
      {/* Brand header */}
      <div className="flex items-center justify-between px-4 pt-4 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent)] text-white shadow-sm">
            <AudioLines className="h-4 w-4" strokeWidth={2.2} />
          </div>
          <div>
            <div className="flex items-baseline gap-1.5">
              <span className="font-display text-[21px] leading-none tracking-tight text-[var(--ink-primary)]">
                Cadence
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
              Private Audio Transcription
            </p>
          </div>
        </div>
        <button
          onClick={onCloseMobile}
          className="rounded-md p-1.5 text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] lg:hidden"
          aria-label="Close library"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Primary CTA */}
      <div className="px-3.5 pb-3">
        <button
          onClick={() => {
            onNewSession();
            onCloseMobile();
          }}
          className={`flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-[13px] font-medium transition-all ${
            isNewSession
              ? "bg-[var(--ink-primary)] text-[var(--bg-surface)] shadow-sm"
              : "bg-[var(--accent)] text-white shadow-sm hover:bg-[var(--accent-hover)] active:scale-[0.99]"
          }`}
        >
          <Plus className="h-4 w-4" strokeWidth={2.2} />
          New Transcription
        </button>
      </div>

      {/* Search & filter */}
      <div className="space-y-2 border-b border-[var(--border-hairline)] px-3.5 pb-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search library…"
            className="w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-1.5 pr-7 pl-8 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
          {query && (
            <button
              onClick={() => setQuery("")}
              className="absolute top-1/2 right-2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex gap-1 rounded-md bg-[var(--bg-app)] p-0.5 text-[11.5px]">
          {(
            [
              ["all", "All"],
              ["transcribed", "Done"],
              ["pending", "Pending"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setFilter(key)}
              className={`flex-1 rounded-[5px] py-1 font-medium transition-colors ${
                filter === key
                  ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Library list */}
      <div className="flex-1 overflow-y-auto px-2.5 py-2.5">
        <div className="mb-1.5 flex items-center justify-between px-1.5">
          <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            Recordings ({filtered.length})
          </span>
        </div>

        {filtered.length === 0 ? (
          <div className="mt-8 px-3 text-center">
            <FileAudio className="mx-auto mb-2 h-6 w-6 text-[var(--ink-muted)] opacity-60" />
            <p className="text-[12.5px] text-[var(--ink-secondary)]">
              {items.length === 0
                ? "No recordings yet"
                : "No matches found"}
            </p>
            <p className="mt-1 text-[11.5px] text-[var(--ink-muted)]">
              {items.length === 0
                ? "Drop an audio file or record from your microphone."
                : "Try a different search term or filter."}
            </p>
          </div>
        ) : (
          <ul className="space-y-1">
            {filtered.map((item) => {
              const isSelected = !isNewSession && selectedId === item.id;
              const isQueued = item.activeJob?.status === "queued";
              const isWorking =
                item.activeJob &&
                (item.activeJob.status === "loading_model" ||
                  item.activeJob.status === "transcribing");

              return (
                <li key={item.id} className="group relative">
                  <button
                    onClick={() => {
                      setConfirmDeleteId(null);
                      onSelectItem(item.id);
                      onCloseMobile();
                    }}
                    className={`w-full rounded-lg border px-2.5 py-2.5 text-left transition-all ${
                      isSelected
                        ? "border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-xs"
                        : "border-transparent hover:bg-[var(--bg-app)]/75"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          {isWorking ? (
                            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]" />
                          ) : isQueued ? (
                            <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                          ) : item.hasTranscript ? (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--success)]" />
                          ) : (
                            <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
                          )}
                          <span className="truncate text-[13px] font-medium text-[var(--ink-primary)]">
                            {item.title}
                          </span>
                        </div>

                        {(isWorking || isQueued) && (
                          <div className="mt-1">
                            <span className="inline-flex items-center rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--accent)]">
                              {isWorking
                                ? "Transcribing…"
                                : item.activeJob?.queuePosition
                                ? `Queued #${item.activeJob.queuePosition}`
                                : "Queued"}
                            </span>
                          </div>
                        )}

                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--ink-muted)]">
                          {item.duration != null ? (
                            <span className="font-mono-tabular">
                              {formatTime(item.duration)}
                            </span>
                          ) : item.audioSize ? (
                            <span className="font-mono-tabular">
                              {formatBytes(item.audioSize)}
                            </span>
                          ) : null}
                          {item.wordCount > 0 && (
                            <span>{item.wordCount.toLocaleString()} words</span>
                          )}
                          <span>· {formatRelativeDate(item.updatedAt)}</span>
                        </div>

                        {item.preview && (
                          <p className="mt-1.5 line-clamp-2 text-[11.5px] leading-relaxed text-[var(--ink-secondary)]">
                            {item.preview}
                          </p>
                        )}
                      </div>
                    </div>
                  </button>

                  {/* Hover delete action */}
                  {confirmDeleteId === item.id ? (
                    <div className="absolute top-2 right-2 flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1 shadow-md">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteItem(item.id);
                          setConfirmDeleteId(null);
                        }}
                        className="rounded px-1.5 py-0.5 text-[11px] font-medium bg-red-600 text-white hover:bg-red-700"
                      >
                        Delete
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteId(null);
                        }}
                        className="rounded px-1.5 py-0.5 text-[11px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmDeleteId(item.id);
                      }}
                      className="absolute top-2 right-2 rounded-md p-1 text-[var(--ink-muted)] opacity-0 transition-opacity group-hover:opacity-100 hover:bg-[var(--bg-subtle)] hover:text-red-600"
                      title="Delete recording"
                      aria-label={`Delete ${item.title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Footer: quality preset selector + theme toggle */}
      <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] px-3 py-2.5">
        <button
          onClick={onOpenModelPicker}
          className="group flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-[var(--bg-app)]"
          title="Change model"
        >
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--bg-app)] text-[var(--ink-secondary)] group-hover:bg-[var(--bg-surface)] group-hover:text-[var(--accent)]">
            <Cpu className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  status?.modelStatus === "ready"
                    ? "bg-[var(--success)]"
                    : status?.modelStatus === "loading"
                    ? "animate-pulse bg-[var(--accent)]"
                    : status?.modelStatus === "unavailable"
                    ? "bg-amber-500"
                    : "bg-[var(--success)]/70"
                }`}
              />
              <span className="truncate text-[12px] font-medium text-[var(--ink-primary)]">
                {modelDisplayName}
              </span>
            </div>
            <p className="text-[10.5px] text-[var(--ink-muted)]">
              {status?.modelStatus === "loading"
                ? "Getting ready…"
                : "Model · Private"}
            </p>
          </div>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)] group-hover:text-[var(--ink-primary)]" />
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <button
            onClick={onOpenFolderSettings}
            className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1.5 text-[var(--ink-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]"
            title="Default save location"
            aria-label="Default save location"
          >
            <Folder className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={onToggleDarkMode}
            className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1.5 text-[var(--ink-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]"
            title={darkMode ? "Switch to light studio" : "Switch to dark studio"}
            aria-label="Toggle color theme"
          >
            {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden h-full shrink-0 lg:block">{sidebarContent}</div>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/35 backdrop-blur-[2px]"
            onClick={onCloseMobile}
          />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
