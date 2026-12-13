import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronsUpDown,
  Cpu,
  Download,
  ExternalLink,
} from "lucide-react";
import type { ModelPreset } from "../types";

interface ModelMenuProps {
  value: string;
  defaultModelId: string;
  presets: ModelPreset[];
  onChange: (modelId: string) => void;
  variant?: "card" | "compact" | "field";
  align?: "left" | "right";
}

export function ModelMenu({
  value,
  defaultModelId,
  presets,
  onChange,
  variant = "compact",
  align = "left",
}: ModelMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const selectedPreset = presets.find((p) => p.id === value);
  const displayName =
    selectedPreset?.name ?? value.split("/").pop() ?? value;

  // Include custom default model if not in presets
  const options: ModelPreset[] = (() => {
    const list = [...presets];
    if (defaultModelId && !list.some((p) => p.id === defaultModelId)) {
      list.unshift({
        id: defaultModelId,
        name: defaultModelId.split("/").pop() ?? defaultModelId,
        subtitle: "Custom",
        size: "",
        description: "Custom model configured in Settings.",
        supportsTranscriptMode: defaultModelId.toLowerCase().includes("cohere"),
        supportsWordTimestamps: true,
        languageScope: "",
        recommended: false,
        cached: true,
      });
    }
    return list;
  })();

  const handleSelect = (id: string) => {
    onChange(id);
    setOpen(false);
  };

  return (
    <div ref={rootRef} className={`relative ${variant === "compact" ? "inline-block" : "w-full"}`}>
      {variant === "card" ? (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="listbox"
          aria-expanded={open}
          className={`group flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-all ${
            open
              ? "border-[var(--accent)] bg-[var(--bg-surface)] ring-2 ring-[var(--accent)]/15"
              : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]/65 hover:border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
          }`}
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                {displayName}
              </span>
              {selectedPreset?.subtitle && (
                <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-secondary)]">
                  {selectedPreset.subtitle}
                </span>
              )}
              {selectedPreset ? (
                selectedPreset.cached ? (
                  <span className="rounded bg-[var(--success-soft)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--success)]">
                    Ready
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--ink-muted)]">
                    <Download className="h-2.5 w-2.5" />
                    {selectedPreset.size}
                  </span>
                )
              ) : (
                <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--ink-muted)]">
                  Custom
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-[11.5px] text-[var(--ink-muted)]">
              {selectedPreset?.description ??
                "Determines transcription speed, accuracy, and device memory use."}
            </p>
          </div>
          <ChevronsUpDown className="h-4 w-4 shrink-0 text-[var(--ink-muted)] transition-colors group-hover:text-[var(--ink-primary)]" />
        </button>
      ) : variant === "field" ? (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="listbox"
          aria-expanded={open}
          className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[12.5px] transition-all ${
            open
              ? "border-[var(--accent)] bg-[var(--bg-surface)] ring-2 ring-[var(--accent)]/15"
              : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] hover:border-[var(--border-strong)]"
          }`}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Cpu className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
            <span className="truncate font-medium text-[var(--ink-primary)]">
              {displayName}
            </span>
          </span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="listbox"
          aria-expanded={open}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] transition-all ${
            open
              ? "border-[var(--accent)] bg-[var(--bg-surface)] text-[var(--ink-primary)] ring-2 ring-[var(--accent)]/15"
              : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]/55 text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
          }`}
        >
          <Cpu className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
          <span className="font-medium text-[var(--ink-primary)]">{displayName}</span>
          {selectedPreset?.cached && (
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--success)]" />
          )}
          <ChevronsUpDown className="h-3 w-3 shrink-0 text-[var(--ink-muted)]" />
        </button>
      )}

      {/* Rich Floating Popover Menu */}
      {open && (
        <div
          role="listbox"
          className={`absolute z-50 mt-1.5 overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-xl ${
            variant === "card"
              ? "right-0 left-0"
              : variant === "field"
              ? "right-0 left-0"
              : align === "right"
              ? "right-0 w-80"
              : "left-0 w-80"
          }`}
        >
          <div className="max-h-72 space-y-0.5 overflow-y-auto p-1.5">
            {options.map((opt) => {
              const isSelected = opt.id === value;
              const isDefault = opt.id === defaultModelId;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => handleSelect(opt.id)}
                  className={`flex w-full items-start justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                    isSelected
                      ? "bg-[var(--accent-soft)]/60"
                      : "hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                        {opt.name}
                      </span>
                      {isDefault && (
                        <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-muted)]">
                          Default
                        </span>
                      )}
                      {opt.cached ? (
                        <span className="rounded bg-[var(--success-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--success)]">
                          Ready
                        </span>
                      ) : opt.size ? (
                        <span className="inline-flex items-center gap-0.5 rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--ink-muted)]">
                          <Download className="h-2.5 w-2.5" />
                          {opt.size}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 line-clamp-1 text-[11px] text-[var(--ink-muted)]">
                      {opt.subtitle ? `${opt.subtitle} · ` : ""}
                      {opt.description}
                    </p>
                  </div>
                  <div className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                    {isSelected && (
                      <Check
                        className="h-3.5 w-3.5 text-[var(--accent)]"
                        strokeWidth={2.5}
                      />
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]/40 px-3 py-2 text-[11px] text-[var(--ink-muted)]">
            <span>Applies to this task only</span>
            <a
              href="https://huggingface.co/spaces/hf-audio/open_asr_leaderboard"
              target="_blank"
              rel="noreferrer"
              onClick={() => setOpen(false)}
              className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
            >
              Benchmarks
              <ExternalLink className="h-2.5 w-2.5" />
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
