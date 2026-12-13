import { useCallback, useEffect, useRef, useState } from "react";
import { Menu } from "lucide-react";
import {
  cancelJob,
  deleteItem,
  fetchItem,
  fetchItems,
  fetchStatus,
  setActiveModel,
  setDefaultOutputDir,
  startTranscription,
  subscribeJob,
  updateItem,
  uploadAudio,
} from "./api";
import { NewSessionView } from "./components/NewSessionView";
import { SettingsModal, type SettingsTab } from "./components/SettingsModal";
import { Sidebar } from "./components/Sidebar";
import { TranscriptWorkspace } from "./components/TranscriptWorkspace";
import { WaveformPlayer } from "./components/WaveformPlayer";
import type {
  LibraryItem,
  ReaderPrefs,
  StudioStatus,
  TranscriptionJob,
} from "./types";

const DEFAULT_PREFS: ReaderPrefs = {
  fontFamily: "serif",
  fontSize: "md",
  showTimestamps: true,
  autoScroll: true,
};

export default function App() {
  const [status, setStatus] = useState<StudioStatus | null>(null);
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedItem, setSelectedItem] = useState<LibraryItem | null>(null);
  const [isNewSession, setIsNewSession] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loadingLibrary, setLoadingLibrary] = useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("model");
  const [toast, setToast] = useState<string | null>(null);

  const openSettings = useCallback((tab: SettingsTab = "model") => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  }, []);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem("cadence-theme");
    if (saved) return saved === "dark";
    return false;
  });

  const [prefs, setPrefs] = useState<ReaderPrefs>(() => {
    try {
      const raw = localStorage.getItem("cadence-reader-prefs");
      return raw ? { ...DEFAULT_PREFS, ...JSON.parse(raw) } : DEFAULT_PREFS;
    } catch {
      return DEFAULT_PREFS;
    }
  });

  // Audio playback state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const jobUnsubsRef = useRef<Map<string, () => void>>(new Map());

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3200);
  }, []);

  // Apply dark mode class
  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    localStorage.setItem("cadence-theme", darkMode ? "dark" : "light");
  }, [darkMode]);

  useEffect(() => {
    localStorage.setItem("cadence-reader-prefs", JSON.stringify(prefs));
  }, [prefs]);

  const refreshItem = useCallback(async (id: string) => {
    try {
      const full = await fetchItem(id);
      setSelectedItem((curr) => (curr?.id === id || curr === null ? full : curr));
      setItems((prev) => {
        const exists = prev.some((i) => i.id === id);
        if (!exists) return [full, ...prev];
        return prev.map((i) => (i.id === id ? { ...i, ...full } : i));
      });
    } catch {
      // ignore transient error
    }
  }, []);

  const attachJobSubscription = useCallback(
    (job: TranscriptionJob) => {
      if (jobUnsubsRef.current.has(job.id)) return;
      const unsub = subscribeJob(job.id, (updatedJob) => {
        const clearJob =
          updatedJob.status === "completed" || updatedJob.status === "cancelled";
        setItems((prev) =>
          prev.map((it) =>
            it.id === updatedJob.itemId
              ? {
                  ...it,
                  activeJob: clearJob ? null : updatedJob,
                }
              : it
          )
        );
        setSelectedItem((curr) =>
          curr && curr.id === updatedJob.itemId
            ? {
                ...curr,
                activeJob: clearJob ? null : updatedJob,
              }
            : curr
        );

        if (updatedJob.status === "completed") {
          jobUnsubsRef.current.delete(updatedJob.id);
          refreshItem(updatedJob.itemId);
          fetchStatus().then(setStatus).catch(() => {});
          showToast(`Finished transcribing ${updatedJob.audioFilename}`);
        } else if (
          updatedJob.status === "error" ||
          updatedJob.status === "cancelled"
        ) {
          jobUnsubsRef.current.delete(updatedJob.id);
          fetchStatus().then(setStatus).catch(() => {});
        }
      });
      jobUnsubsRef.current.set(job.id, unsub);
    },
    [refreshItem, showToast]
  );

  // Initial load
  useEffect(() => {
    let active = true;
    Promise.all([fetchStatus(), fetchItems()])
      .then(([st, list]) => {
        if (!active) return;
        setStatus(st);
        setItems(list);
        st.activeJobs.forEach(attachJobSubscription);
        if (list.length > 0) {
          setSelectedId(list[0].id);
          setIsNewSession(false);
        } else {
          setIsNewSession(true);
        }
      })
      .catch(() => {
        if (active) setIsNewSession(true);
      })
      .finally(() => {
        if (active) setLoadingLibrary(false);
      });

    return () => {
      active = false;
      jobUnsubsRef.current.forEach((unsub) => unsub());
      jobUnsubsRef.current.clear();
    };
  }, [attachJobSubscription]);

  // Load full item details when selection changes
  useEffect(() => {
    if (!selectedId || isNewSession) {
      setSelectedItem(null);
      return;
    }
    let cancelled = false;
    fetchItem(selectedId)
      .then((item) => {
        if (!cancelled) {
          setSelectedItem(item);
          setCurrentTime(0);
          setDuration(item.duration ?? 0);
          setIsPlaying(false);
          if (item.activeJob && item.activeJob.status !== "error") {
            attachJobSubscription(item.activeJob);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedId, isNewSession, attachJobSubscription]);

  // Audio playback controls
  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, []);

  const seekTo = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const clamped = Math.max(0, Math.min(seconds, audio.duration || seconds));
    audio.currentTime = clamped;
    setCurrentTime(clamped);
  }, []);

  const skipBy = useCallback(
    (delta: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      seekTo(audio.currentTime + delta);
    },
    [seekTo]
  );

  const changeRate = useCallback((rate: number) => {
    setPlaybackRate(rate);
    if (audioRef.current) {
      audioRef.current.playbackRate = rate;
    }
  }, []);

  const changeVolume = useCallback((volume: number) => {
    if (audioRef.current) {
      audioRef.current.volume = volume;
    }
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const isTyping =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        (e.target as HTMLElement)?.isContentEditable;

      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        openSettings("model");
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        if (!isNewSession && selectedItem?.hasTranscript) {
          e.preventDefault();
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }
        return;
      }

      if (isTyping) return;

      if (e.code === "Space" && selectedItem?.audioUrl && !isNewSession) {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "ArrowLeft" && selectedItem?.audioUrl && !isNewSession) {
        e.preventDefault();
        skipBy(-5);
      } else if (e.key === "ArrowRight" && selectedItem?.audioUrl && !isNewSession) {
        e.preventDefault();
        skipBy(5);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isNewSession, selectedItem, togglePlay, skipBy, openSettings]);

  const handleSelectModel = async (modelId: string) => {
    const updatedStatus = await setActiveModel(modelId);
    setStatus(updatedStatus);
    const preset = updatedStatus.modelPresets.find((p) => p.id === modelId);
    showToast(`Switched to ${preset?.name ?? modelId.split("/").pop()}`);
  };

  const handleSaveDefaultOutputDir = async (dir: string) => {
    const updatedStatus = await setDefaultOutputDir(dir);
    setStatus(updatedStatus);
    showToast("Default save location updated");
  };

  const handleUploadAndTranscribe = async (
    files: { blob: Blob; filename: string }[],
    options: {
      modelId: string;
      outputDir: string;
      language: string;
      transcriptMode: "clean" | "verbatim";
      wordTimestamps: boolean;
    }
  ) => {
    if (files.length === 0) return;
    setIsSubmitting(true);
    try {
      let firstUploaded: LibraryItem | null = null;
      for (const { blob, filename } of files) {
        const uploaded = await uploadAudio(blob, filename);
        const job = await startTranscription(uploaded.id, options);
        const withJob: LibraryItem = { ...uploaded, activeJob: job };

        setItems((prev) => [withJob, ...prev]);
        if (!firstUploaded) {
          firstUploaded = withJob;
          setSelectedId(withJob.id);
          setSelectedItem(withJob);
          setIsNewSession(false);
        }
        attachJobSubscription(job);
      }

      if (files.length > 1) {
        showToast(`Queued ${files.length} recordings for transcription`);
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Could not start transcription"
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancelJob = async (jobId: string) => {
    try {
      await cancelJob(jobId);
      showToast("Removed from queue");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not cancel job");
    }
  };

  const handleRetranscribe = async (options: {
    modelId: string;
    language: string;
    transcriptMode: "clean" | "verbatim";
    wordTimestamps: boolean;
  }) => {
    if (!selectedItem) return;
    try {
      const job = await startTranscription(selectedItem.id, options);
      setItems((prev) =>
        prev.map((it) =>
          it.id === selectedItem.id ? { ...it, activeJob: job } : it
        )
      );
      setSelectedItem((curr) =>
        curr ? { ...curr, activeJob: job } : curr
      );
      attachJobSubscription(job);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Could not start transcription"
      );
    }
  };

  const handleSaveEdit = async (patch: {
    text?: string;
    title?: string;
    outputDir?: string;
  }) => {
    if (!selectedItem) return;
    const updated = await updateItem(selectedItem.id, patch);
    setSelectedItem(updated);
    setItems((prev) =>
      prev.map((it) => (it.id === updated.id ? { ...it, ...updated } : it))
    );
    showToast(patch.outputDir ? "Moved transcript folder" : "Saved changes");
  };

  const handleDeleteItem = async (id: string) => {
    try {
      await deleteItem(id, true);
      const remaining = items.filter((it) => it.id !== id);
      setItems(remaining);
      if (selectedId === id) {
        if (remaining.length > 0) {
          setSelectedId(remaining[0].id);
        } else {
          setSelectedId(null);
          setSelectedItem(null);
          setIsNewSession(true);
        }
      }
      showToast("Recording deleted");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to delete item");
    }
  };

  return (
    <div className="flex h-full w-full overflow-hidden bg-[var(--bg-app)] text-[var(--ink-primary)]">
      {/* Hidden native audio element for Range streaming & playback */}
      {selectedItem?.audioUrl && !isNewSession && (
        <audio
          ref={audioRef}
          key={selectedItem.audioUrl}
          src={selectedItem.audioUrl}
          preload="metadata"
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => setIsPlaying(false)}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => {
            if (Number.isFinite(e.currentTarget.duration)) {
              setDuration(e.currentTarget.duration);
            }
            e.currentTarget.playbackRate = playbackRate;
          }}
        />
      )}

      {/* Sidebar */}
      <Sidebar
        items={items}
        selectedId={selectedId}
        isNewSession={isNewSession}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((v) => !v)}
        onSelectItem={(id) => {
          setIsNewSession(false);
          setSelectedId(id);
        }}
        onNewSession={() => setIsNewSession(true)}
        onDeleteItem={handleDeleteItem}
        onOpenSettings={() => openSettings("model")}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />

      {/* Main workspace */}
      <main className="relative flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar */}
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 lg:hidden">
          <button
            onClick={() => setMobileSidebarOpen(true)}
            className="inline-flex items-center gap-2 rounded-md px-2 py-1 text-[13px] font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
          >
            <Menu className="h-4 w-4" />
            Library ({items.length})
          </button>
          <span className="font-display text-[19px]">Cadence</span>
        </div>

        {loadingLibrary ? (
          <div className="flex flex-1 items-center justify-center text-[13.5px] text-[var(--ink-muted)]">
            Loading studio library…
          </div>
        ) : isNewSession || !selectedItem ? (
          <NewSessionView
            languages={status?.languages ?? []}
            activeModelId={
              status?.modelId ?? "CohereLabs/cohere-transcribe-2.0-nano"
            }
            modelPresets={status?.modelPresets ?? []}
            defaultOutputDir={
              status?.defaultOutputDir ?? status?.outputDir ?? "outputs"
            }
            isSubmitting={isSubmitting}
            onOpenModelPicker={() => openSettings("model")}
            onSaveDefaultOutputDir={handleSaveDefaultOutputDir}
            onStartUploadAndTranscribe={handleUploadAndTranscribe}
          />
        ) : (
          <>
            <TranscriptWorkspace
              item={selectedItem}
              languages={status?.languages ?? []}
              activeModelId={
                status?.modelId ?? "CohereLabs/cohere-transcribe-2.0-nano"
              }
              modelPresets={status?.modelPresets ?? []}
              currentTime={currentTime}
              duration={duration}
              isPlaying={isPlaying}
              prefs={prefs}
              onChangePrefs={setPrefs}
              onSeek={seekTo}
              onSaveEdit={handleSaveEdit}
              onOpenModelPicker={() => openSettings("model")}
              onCancelJob={handleCancelJob}
              onRetranscribe={handleRetranscribe}
              searchInputRef={searchInputRef}
            />

            {selectedItem.audioUrl && (
              <WaveformPlayer
                audioUrl={selectedItem.audioUrl}
                currentTime={currentTime}
                duration={duration || selectedItem.duration || 0}
                isPlaying={isPlaying}
                playbackRate={playbackRate}
                darkMode={darkMode}
                onTogglePlay={togglePlay}
                onSeek={seekTo}
                onSkip={skipBy}
                onChangeRate={changeRate}
                onVolumeChange={changeVolume}
              />
            )}
          </>
        )}

        {/* Unified Settings modal (Model, Save Location, Appearance) */}
        <SettingsModal
          open={settingsOpen}
          initialTab={settingsTab}
          activeModelId={
            status?.modelId ?? "CohereLabs/cohere-transcribe-2.0-nano"
          }
          loadedModelId={status?.loadedModelId ?? null}
          runtime={status?.runtime}
          presets={status?.modelPresets ?? []}
          defaultOutputDir={
            status?.defaultOutputDir ?? status?.outputDir ?? "outputs"
          }
          projectOutputDir={status?.outputDir ?? "outputs"}
          darkMode={darkMode}
          onSelectModel={handleSelectModel}
          onSaveDefaultDir={handleSaveDefaultOutputDir}
          onChangeDarkMode={setDarkMode}
          onClose={() => setSettingsOpen(false)}
        />

        {/* Toast notification */}
        {toast && (
          <div className="pointer-events-none fixed right-5 bottom-20 z-50 rounded-lg border border-[var(--border-strong)] bg-[var(--ink-primary)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--bg-surface)] shadow-lg">
            {toast}
          </div>
        )}
      </main>
    </div>
  );
}
