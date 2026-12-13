import type {
  ExportFormat,
  LibraryItem,
  StudioStatus,
  TranscriptionJob,
} from "./types";

async function parseJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const err = await res.json();
      if (err?.error) message = err.error;
    } catch {
      // ignore non-json error bodies
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export async function fetchStatus(): Promise<StudioStatus> {
  const res = await fetch("/api/status");
  return parseJson<StudioStatus>(res);
}

export async function setActiveModel(modelId: string): Promise<StudioStatus> {
  const res = await fetch("/api/model", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ modelId }),
  });
  return parseJson<StudioStatus>(res);
}

export async function setDefaultOutputDir(
  outputDir: string
): Promise<StudioStatus> {
  const res = await fetch("/api/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ defaultOutputDir: outputDir }),
  });
  return parseJson<StudioStatus>(res);
}

export async function pickFolder(initialDir?: string): Promise<string | null> {
  const res = await fetch("/api/pick-folder", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ initialDir: initialDir || "" }),
  });
  const data = await parseJson<{ path: string | null; cancelled?: boolean }>(res);
  return data.path ?? null;
}

export async function fetchItems(): Promise<LibraryItem[]> {
  const res = await fetch("/api/items");
  const data = await parseJson<{ items: LibraryItem[] }>(res);
  return data.items;
}

export async function fetchItem(id: string): Promise<LibraryItem> {
  const res = await fetch(`/api/items/${encodeURIComponent(id)}`);
  return parseJson<LibraryItem>(res);
}

export async function uploadAudio(
  file: Blob,
  filename: string
): Promise<LibraryItem> {
  const res = await fetch("/api/upload", {
    method: "POST",
    headers: {
      "X-Filename": encodeURIComponent(filename),
      "Content-Type": file.type || "application/octet-stream",
    },
    body: file,
  });
  return parseJson<LibraryItem>(res);
}

export async function startTranscription(
  itemId: string,
  options: {
    modelId?: string;
    outputDir?: string;
    language: string;
    transcriptMode: "clean" | "verbatim";
    wordTimestamps: boolean;
  }
): Promise<TranscriptionJob> {
  const res = await fetch(
    `/api/items/${encodeURIComponent(itemId)}/transcribe`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(options),
    }
  );
  return parseJson<TranscriptionJob>(res);
}

export function subscribeJob(
  jobId: string,
  onEvent: (job: TranscriptionJob) => void,
  onError?: () => void
): () => void {
  const es = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);
  es.onmessage = (evt) => {
    try {
      const data = JSON.parse(evt.data) as TranscriptionJob;
      onEvent(data);
      if (
        data.status === "completed" ||
        data.status === "error" ||
        data.status === "cancelled"
      ) {
        es.close();
      }
    } catch {
      // ignore malformed messages
    }
  };
  es.onerror = () => {
    es.close();
    onError?.();
  };
  return () => es.close();
}

export async function cancelJob(jobId: string): Promise<TranscriptionJob> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
    method: "DELETE",
  });
  return parseJson<TranscriptionJob>(res);
}

export async function updateItem(
  itemId: string,
  patch: { text?: string; title?: string; outputDir?: string }
): Promise<LibraryItem> {
  const res = await fetch(`/api/items/${encodeURIComponent(itemId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return parseJson<LibraryItem>(res);
}

export async function deleteItem(
  itemId: string,
  deleteAudio = true
): Promise<void> {
  const res = await fetch(
    `/api/items/${encodeURIComponent(itemId)}?deleteAudio=${deleteAudio}`,
    { method: "DELETE" }
  );
  await parseJson(res);
}

export function getExportUrl(itemId: string, format: ExportFormat): string {
  return `/api/items/${encodeURIComponent(itemId)}/export?format=${format}`;
}
