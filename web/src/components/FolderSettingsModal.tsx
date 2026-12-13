import { useEffect, useState } from "react";
import { Folder, FolderOpen, RotateCcw, X } from "lucide-react";
import { pickFolder } from "../api";

interface FolderSettingsModalProps {
  open: boolean;
  defaultOutputDir: string;
  projectOutputDir: string;
  onSaveDefaultDir: (dir: string) => Promise<void>;
  onClose: () => void;
}

export function FolderSettingsModal({
  open,
  defaultOutputDir,
  projectOutputDir,
  onSaveDefaultDir,
  onClose,
}: FolderSettingsModalProps) {
  const [draft, setDraft] = useState(defaultOutputDir);
  const [browsing, setBrowsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(defaultOutputDir);
      setError(null);
    }
  }, [open, defaultOutputDir]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleBrowse = async () => {
    setBrowsing(true);
    setError(null);
    try {
      const picked = await pickFolder(draft);
      if (picked) setDraft(picked);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open folder picker");
    } finally {
      setBrowsing(false);
    }
  };

  const handleSave = async (targetDir: string) => {
    const cleaned = targetDir.trim();
    if (!cleaned) {
      setError("Please choose or enter a folder path.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSaveDefaultDir(cleaned);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save folder");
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
      aria-label="Default Save Location"
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-[var(--border-hairline)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
              <Folder className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-[15.5px] font-semibold text-[var(--ink-primary)]">
                Default Save Location
              </h2>
              <p className="text-[12px] text-[var(--ink-muted)]">
                New transcripts are saved here automatically unless you pick a different folder.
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
        <div className="space-y-4 px-5 py-4">
          <div>
            <label className="mb-1.5 block text-[12px] font-medium text-[var(--ink-secondary)]">
              Folder path
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="~/Documents/Transcripts"
                className="font-mono-tabular flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:bg-[var(--bg-surface)] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleBrowse}
                disabled={browsing}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-[12.5px] font-medium text-[var(--ink-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                {browsing ? "Opening…" : "Browse…"}
              </button>
            </div>
            <p className="mt-1.5 text-[11.5px] text-[var(--ink-muted)]">
              The folder will be created automatically if it doesn&apos;t exist yet.
            </p>
          </div>

          {error && (
            <p className="rounded-lg bg-red-500/10 px-3 py-2 text-[12px] text-red-600 dark:text-red-400">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between border-t border-[var(--border-hairline)] pt-3.5">
            <button
              type="button"
              onClick={() => setDraft(projectOutputDir)}
              disabled={draft === projectOutputDir}
              className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink-primary)] disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset to default
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving || !draft.trim()}
                onClick={() => handleSave(draft)}
                className="rounded-lg bg-[var(--accent)] px-4 py-1.5 text-[12.5px] font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
              >
                {saving ? "Saving…" : "Save Default"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
