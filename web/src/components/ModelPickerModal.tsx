import { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import type { ModelPreset, RuntimeInfo } from "../types";

interface ModelPickerModalProps {
  open: boolean;
  activeModelId: string;
  loadedModelId: string | null;
  runtime?: RuntimeInfo;
  presets: ModelPreset[];
  onSelectModel: (modelId: string) => Promise<void>;
  onClose: () => void;
}

export function ModelPickerModal({
  open,
  activeModelId,
  loadedModelId,
  runtime,
  presets,
  onSelectModel,
  onClose,
}: ModelPickerModalProps) {
  const isCustomActive = !presets.some((p) => p.id === activeModelId);
  const [customId, setCustomId] = useState(isCustomActive ? activeModelId : "");
  const [showAdvanced, setShowAdvanced] = useState(isCustomActive);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      const custom = !presets.some((p) => p.id === activeModelId);
      setCustomId(custom ? activeModelId : "");
      setShowAdvanced(custom);
      setError(null);
    }
  }, [open, activeModelId, presets]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const choose = async (modelId: string) => {
    const trimmed = modelId.trim();
    if (!trimmed) {
      setError("Enter a model name or folder path.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSelectModel(trimmed);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change preset");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Model"
    >
      <div
        className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-[var(--border-hairline)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
              <SlidersHorizontal className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-[15.5px] font-semibold text-[var(--ink-primary)]">
                Model
              </h2>
              <p className="text-[12px] text-[var(--ink-muted)]">
                Everything runs privately on your device — pick speed for quick drafts or accuracy for important recordings.{" "}
                <a
                  href="https://huggingface.co/spaces/hf-audio/open_asr_leaderboard"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 font-medium text-[var(--accent)] hover:underline"
                >
                  Compare benchmarks
                  <ExternalLink className="h-3 w-3" />
                </a>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-md p-1 text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Curated Presets */}
          <div className="space-y-2">
            {presets.map((preset) => {
              const isSelected = preset.id === activeModelId;
              const isLoaded = preset.id === loadedModelId;
              return (
                <button
                  key={preset.id}
                  disabled={saving}
                  onClick={() => choose(preset.id)}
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
                        {preset.subtitle && (
                          <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-secondary)]">
                            {preset.subtitle}
                          </span>
                        )}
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

                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-[var(--ink-muted)]">
                        <span>{preset.languageScope}</span>
                        {preset.supportsTranscriptMode && (
                          <>
                            <span>·</span>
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
                      Use any <strong className="font-medium text-[var(--ink-secondary)]">speech-to-text (Automatic Speech Recognition)</strong>{" "}
                      Whisper model in <code className="font-mono-tabular">faster-whisper</code> / CTranslate2 format (e.g.{" "}
                      <code className="font-mono-tabular">tiny</code>,{" "}
                      <code className="font-mono-tabular">Systran/faster-whisper-large-v3</code>), or a local folder path.
                    </>
                  ) : (
                    <>
                      Use any <strong className="font-medium text-[var(--ink-secondary)]">speech-to-text (Automatic Speech Recognition)</strong>{" "}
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
                    choose(customId);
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
                    disabled={saving || !customId.trim()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--ink-primary)] px-3 py-1.5 text-[12px] font-medium text-[var(--bg-surface)] transition-opacity hover:opacity-90 disabled:opacity-40"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Use
                  </button>
                </form>
                {error && (
                  <p className="mt-2 text-[12px] text-red-600 dark:text-red-400">
                    {error}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
