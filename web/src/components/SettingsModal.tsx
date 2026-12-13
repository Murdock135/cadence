import { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  ExternalLink,
  Folder,
  FolderOpen,
  Moon,
  Palette,
  RotateCcw,
  Settings,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import { pickFolder } from "../api";
import type { ModelPreset, RuntimeInfo } from "../types";

export type SettingsTab = "model" | "storage" | "appearance";

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  activeModelId: string;
  loadedModelId: string | null;
  runtime?: RuntimeInfo;
  presets: ModelPreset[];
  defaultOutputDir: string;
  projectOutputDir: string;
  darkMode: boolean;
  onSelectModel: (modelId: string) => Promise<void>;
  onSaveDefaultDir: (dir: string) => Promise<void>;
  onChangeDarkMode: (dark: boolean) => void;
  onClose: () => void;
}

export function SettingsModal({
  open,
  initialTab = "model",
  activeModelId,
  loadedModelId,
  runtime,
  presets,
  defaultOutputDir,
  projectOutputDir,
  darkMode,
  onSelectModel,
  onSaveDefaultDir,
  onChangeDarkMode,
  onClose,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);

  // Model tab state
  const isCustomActive = !presets.some((p) => p.id === activeModelId);
  const [customId, setCustomId] = useState(isCustomActive ? activeModelId : "");
  const [showAdvanced, setShowAdvanced] = useState(isCustomActive);
  const [savingModel, setSavingModel] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);

  // Storage tab state
  const [folderDraft, setFolderDraft] = useState(defaultOutputDir);
  const [browsingFolder, setBrowsingFolder] = useState(false);
  const [savingFolder, setSavingFolder] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      const custom = !presets.some((p) => p.id === activeModelId);
      setCustomId(custom ? activeModelId : "");
      setShowAdvanced(custom);
      setModelError(null);
      setFolderDraft(defaultOutputDir);
      setFolderError(null);
    }
  }, [open, initialTab, activeModelId, presets, defaultOutputDir]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const chooseModel = async (modelId: string) => {
    const trimmed = modelId.trim();
    if (!trimmed) {
      setModelError("Enter a model name or folder path.");
      return;
    }
    setSavingModel(true);
    setModelError(null);
    try {
      await onSelectModel(trimmed);
    } catch (err) {
      setModelError(err instanceof Error ? err.message : "Could not change model");
    } finally {
      setSavingModel(false);
    }
  };

  const handleBrowseFolder = async () => {
    setBrowsingFolder(true);
    setFolderError(null);
    try {
      const picked = await pickFolder(folderDraft);
      if (picked) setFolderDraft(picked);
    } catch (err) {
      setFolderError(
        err instanceof Error ? err.message : "Could not open folder picker"
      );
    } finally {
      setBrowsingFolder(false);
    }
  };

  const handleSaveFolder = async () => {
    const cleaned = folderDraft.trim();
    if (!cleaned) {
      setFolderError("Please choose or enter a folder path.");
      return;
    }
    setSavingFolder(true);
    setFolderError(null);
    try {
      await onSaveDefaultDir(cleaned);
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : "Could not save folder");
    } finally {
      setSavingFolder(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
    >
      <div
        className="flex max-h-[86vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="border-b border-[var(--border-hairline)] px-5 pt-4 pb-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                <Settings className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-[15.5px] font-semibold text-[var(--ink-primary)]">
                  Settings
                </h2>
                <p className="text-[11.5px] text-[var(--ink-muted)]">
                  Defaults for new recordings · Everything runs privately on your device
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="rounded-md p-1 text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
              aria-label="Close settings"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Clean segmented tabs */}
          <div className="mt-3.5 grid grid-cols-3 gap-1 rounded-lg bg-[var(--bg-subtle)] p-1 text-[12.5px]">
            {(
              [
                ["model", "Model", Cpu],
                ["storage", "Save Location", Folder],
                ["appearance", "Appearance", Palette],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 font-medium transition-all ${
                  tab === key
                    ? "bg-[var(--bg-surface)] dark:bg-[var(--bg-elevated)] text-[var(--ink-primary)] shadow-xs"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {tab === "model" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--ink-muted)]">
                <span>Choose speed for quick drafts or accuracy for important recordings.</span>
                <a
                  href="https://huggingface.co/spaces/hf-audio/open_asr_leaderboard"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 font-medium text-[var(--accent)] hover:underline"
                >
                  Compare benchmarks
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              <div className="space-y-2">
                {presets.map((preset) => {
                  const isSelected = preset.id === activeModelId;
                  const isLoaded = preset.id === loadedModelId;
                  return (
                    <button
                      key={preset.id}
                      disabled={savingModel}
                      onClick={() => chooseModel(preset.id)}
                      className={`w-full rounded-xl border p-3.5 text-left transition-all ${
                        isSelected
                          ? "border-[var(--accent)] bg-[var(--accent-soft)]/50"
                          : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]/40 hover:border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[14px] font-semibold text-[var(--ink-primary)]">
                              {preset.name}
                            </span>
                            {preset.recommended && (
                              <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--accent)]">
                                Recommended
                              </span>
                            )}
                            {preset.cached ? (
                              <span className="inline-flex items-center gap-1 rounded bg-[var(--success-soft)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--success)]">
                                {isLoaded ? "Active" : "Ready"}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--ink-muted)]">
                                <Download className="h-2.5 w-2.5" />
                                Downloads once ({preset.size})
                              </span>
                            )}
                          </div>

                          <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--ink-secondary)]">
                            {preset.description}
                          </p>

                          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-muted)]">
                            {preset.subtitle && (
                              <span className="font-medium text-[var(--ink-secondary)]">
                                {preset.subtitle}
                              </span>
                            )}
                            {preset.subtitle &&
                              preset.subtitle.toLowerCase() !==
                                preset.languageScope.toLowerCase() && (
                                <>
                                  <span className="opacity-40">·</span>
                                  <span>{preset.languageScope}</span>
                                </>
                              )}
                            {preset.supportsTranscriptMode && (
                              <>
                                <span className="opacity-40">·</span>
                                <span>Polished &amp; word-for-word styles</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div
                          className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                            isSelected
                              ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                              : "border-[var(--border-strong)]"
                          }`}
                        >
                          {isSelected && <Check className="h-3 w-3" strokeWidth={2.5} />}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Collapsible Advanced Custom Model */}
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/35">
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="flex w-full items-center justify-between px-4 py-2.5 text-left text-[12px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                >
                  <span>Advanced: Use a custom model</span>
                  {showAdvanced ? (
                    <ChevronDown className="h-3.5 w-3.5 text-[var(--ink-muted)]" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-[var(--ink-muted)]" />
                  )}
                </button>

                {showAdvanced && (
                  <div className="border-t border-[var(--border-hairline)] px-4 pt-3 pb-4">
                    <p className="text-[11.5px] leading-relaxed text-[var(--ink-muted)]">
                      {runtime?.backend === "faster-whisper" ? (
                        <>
                          Use any{" "}
                          <strong className="font-medium text-[var(--ink-secondary)]">
                            speech-to-text (Automatic Speech Recognition)
                          </strong>{" "}
                          Whisper model in{" "}
                          <code className="font-mono-tabular">faster-whisper</code> / CTranslate2 format (e.g.{" "}
                          <code className="font-mono-tabular">tiny</code>,{" "}
                          <code className="font-mono-tabular">Systran/faster-whisper-large-v3</code>), or a local folder path.
                        </>
                      ) : (
                        <>
                          Use any{" "}
                          <strong className="font-medium text-[var(--ink-secondary)]">
                            speech-to-text (Automatic Speech Recognition)
                          </strong>{" "}
                          model in MLX format from Hugging Face (e.g.{" "}
                          <code className="font-mono-tabular">mlx-community/whisper-medium-mlx</code>), or a local folder path.
                        </>
                      )}
                    </p>
                    <a
                      href={
                        runtime?.backend === "faster-whisper"
                          ? "https://huggingface.co/models?pipeline_tag=automatic-speech-recognition&search=faster-whisper"
                          : "https://huggingface.co/models?pipeline_tag=automatic-speech-recognition&search=mlx"
                      }
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1.5 inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--accent)] hover:underline"
                    >
                      Browse compatible speech-to-text models on Hugging Face
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        chooseModel(customId);
                      }}
                      className="mt-2.5 flex gap-2"
                    >
                      <input
                        type="text"
                        value={customId}
                        onChange={(e) => setCustomId(e.target.value)}
                        placeholder="Model ID or folder path"
                        className="font-mono-tabular flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={savingModel || !customId.trim()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--ink-primary)] px-3 py-1.5 text-[12px] font-medium text-[var(--bg-surface)] transition-opacity hover:opacity-90 disabled:opacity-40"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        Use
                      </button>
                    </form>
                    {modelError && (
                      <p className="mt-2 text-[12px] text-red-600 dark:text-red-400">
                        {modelError}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === "storage" && (
            <div className="space-y-4">
              <p className="text-[12.5px] leading-relaxed text-[var(--ink-secondary)]">
                New transcripts are saved in this folder by default. You can always override the folder for any individual recording.
              </p>

              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-[var(--ink-secondary)]">
                  Default folder
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={folderDraft}
                    onChange={(e) => setFolderDraft(e.target.value)}
                    placeholder="~/Documents/Transcripts"
                    className="font-mono-tabular flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:bg-[var(--bg-surface)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleBrowseFolder}
                    disabled={browsingFolder}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-[12.5px] font-medium text-[var(--ink-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    {browsingFolder ? "Opening…" : "Browse…"}
                  </button>
                </div>
                <p className="mt-1.5 text-[11.5px] text-[var(--ink-muted)]">
                  The folder will be created automatically if it doesn&apos;t exist yet.
                </p>

                {folderDraft.trim() && (
                  <div className="mt-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 px-3 py-2">
                    <p className="text-[10.5px] font-medium uppercase tracking-wider text-[var(--ink-muted)]">
                      Full path
                    </p>
                    <p className="font-mono-tabular mt-0.5 break-words text-[11.5px] text-[var(--ink-secondary)]">
                      {folderDraft.trim()}
                    </p>
                  </div>
                )}
              </div>

              {folderError && (
                <p className="rounded-lg bg-red-500/10 px-3 py-2 text-[12px] text-red-600 dark:text-red-400">
                  {folderError}
                </p>
              )}

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setFolderDraft(projectOutputDir)}
                  disabled={folderDraft === projectOutputDir}
                  className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] disabled:opacity-40"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset to default
                </button>
                <button
                  type="button"
                  disabled={
                    savingFolder ||
                    !folderDraft.trim() ||
                    folderDraft.trim() === defaultOutputDir
                  }
                  onClick={handleSaveFolder}
                  className="rounded-lg bg-[var(--accent)] px-4 py-1.5 text-[12.5px] font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-40"
                >
                  {savingFolder ? "Saving…" : "Save Folder"}
                </button>
              </div>
            </div>
          )}

          {tab === "appearance" && (
            <div className="space-y-4">
              <p className="text-[12.5px] text-[var(--ink-secondary)]">
                Choose the studio theme that feels most comfortable for reading and editing.
              </p>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => onChangeDarkMode(false)}
                  className={`rounded-xl border p-4 text-left transition-all ${
                    !darkMode
                      ? "border-[var(--accent)] bg-[var(--accent-soft)]/40"
                      : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]/40 hover:border-[var(--border-strong)]"
                  }`}
                >
                  <div className="mb-3 flex h-16 flex-col justify-between rounded-lg border border-[#e4e1d8] bg-[#f6f5f0] p-2.5">
                    <div className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-[#d94e2a]" />
                      <span className="h-1.5 w-14 rounded-full bg-[#171614]/20" />
                    </div>
                    <div className="space-y-1">
                      <span className="block h-1.5 w-full rounded-full bg-[#171614]/15" />
                      <span className="block h-1.5 w-2/3 rounded-full bg-[#171614]/10" />
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--ink-primary)]">
                      <Sun className="h-4 w-4 text-[var(--accent)]" />
                      Light
                    </span>
                    {!darkMode && (
                      <Check className="h-4 w-4 text-[var(--accent)]" strokeWidth={2.5} />
                    )}
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-[var(--ink-muted)]">
                    Warm paper surface for daytime reading
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => onChangeDarkMode(true)}
                  className={`rounded-xl border p-4 text-left transition-all ${
                    darkMode
                      ? "border-[var(--accent)] bg-[var(--accent-soft)]/40"
                      : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]/40 hover:border-[var(--border-strong)]"
                  }`}
                >
                  <div className="mb-3 flex h-16 flex-col justify-between rounded-lg border border-[#2c2c27] bg-[#161614] p-2.5">
                    <div className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-[#ee6340]" />
                      <span className="h-1.5 w-14 rounded-full bg-[#f4f3ee]/25" />
                    </div>
                    <div className="space-y-1">
                      <span className="block h-1.5 w-full rounded-full bg-[#f4f3ee]/20" />
                      <span className="block h-1.5 w-2/3 rounded-full bg-[#f4f3ee]/12" />
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--ink-primary)]">
                      <Moon className="h-4 w-4 text-[var(--accent)]" />
                      Dark
                    </span>
                    {darkMode && (
                      <Check className="h-4 w-4 text-[var(--accent)]" strokeWidth={2.5} />
                    )}
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-[var(--ink-muted)]">
                    Low-glare charcoal studio for night work
                  </p>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]/35 px-5 py-3">
          <span className="text-[11.5px] text-[var(--ink-muted)]">
            {tab === "model"
              ? "Selecting a model applies immediately"
              : tab === "storage"
              ? "Applied to future recordings"
              : "Saved automatically"}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-[12.5px] font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
