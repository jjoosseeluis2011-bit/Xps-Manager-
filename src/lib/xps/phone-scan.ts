import type { LibraryId } from "./types";

function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  if (i <= 0 || i === name.length - 1) return "";
  return name.slice(i + 1).toLowerCase();
}

export type PhonePhase = "idle" | "scanning" | "review" | "importing" | "done";
export type PhoneStatus = "keep" | "duplicate" | "stored";

export interface PhoneScanItem {
  id: string;
  name: string;
  size: number;
  ext: string;
  relativePath: string;
  bucket: LibraryId;
  status: PhoneStatus;
}

export interface PhoneProgress {
  index: number;
  total: number;
  name: string;
}

export interface PhoneResult {
  imported: number;
  failed: number;
  stopped: boolean;
  note: string;
  svz: number;
  sf2: number;
  svd: number;
  wav: number;
  custom: number;
}

const items: PhoneScanItem[] = [];
const readers = new Map<string, () => Promise<Blob>>();
let skippedPlaces = 0;

export function phoneItems(): readonly PhoneScanItem[] {
  return items;
}

export function phoneReader(id: string): (() => Promise<Blob>) | undefined {
  return readers.get(id);
}

export function phoneSkipped(): number {
  return skippedPlaces;
}

export function resetPhoneItems() {
  items.length = 0;
  readers.clear();
  skippedPlaces = 0;
}

export function duplicateKey(name: string, size: number): string {
  return `${name.trim().toLowerCase()}\u0000${size}`;
}

export function bucketForExt(ext: string): LibraryId {
  if (ext === "svz" || ext === "sf2" || ext === "svd") return ext;
  if (ext === "wav" || ext === "aiff" || ext === "aif") return "wav";
  return "custom";
}

export function extFolderName(ext: string): string {
  return ext ? ext.toUpperCase() : "SEM EXTENSAO";
}

export function isEntering(item: PhoneScanItem, includeOthers: boolean): boolean {
  return item.status === "keep" && (includeOthers || item.bucket !== "custom");
}

export function assignStatuses(names: { name: string; size: number }[], existing: { name: string; size: number }[]): PhoneStatus[] {
  const seen = new Map<string, "stored" | "keep">();
  for (const item of existing) seen.set(duplicateKey(item.name, item.size), "stored");
  return names.map((item) => {
    const key = duplicateKey(item.name, item.size);
    const prev = seen.get(key);
    if (prev === "stored") return "stored";
    if (prev === "keep") return "duplicate";
    seen.set(key, "keep");
    return "keep";
  });
}

export function applyPhoneStatuses(existing: { name: string; size: number }[]) {
  const statuses = assignStatuses(items, existing);
  for (let i = 0; i < items.length; i += 1) items[i].status = statuses[i];
  items.sort(
    (a, b) => a.name.localeCompare(b.name, "pt", { numeric: true, sensitivity: "base" }) || a.relativePath.localeCompare(b.relativePath, "pt"),
  );
}

function pushFile(name: string, size: number, relativePath: string, read: () => Promise<Blob>) {
  const clean = name.trim();
  if (!clean || clean === "." || clean === "..") return;
  const id = crypto.randomUUID();
  const ext = extOf(clean);
  items.push({
    id,
    name: clean,
    size: Number.isFinite(size) ? size : 0,
    ext,
    relativePath: relativePath || clean,
    bucket: bucketForExt(ext),
    status: "keep",
  });
  readers.set(id, read);
}

function fileRelative(file: File): string {
  const withPath = file as File & { webkitRelativePath?: string };
  return withPath.webkitRelativePath || file.name;
}

function yieldThread(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

export async function collectFileList(list: FileList | File[], signal: AbortSignal, onProgress: (count: number) => void) {
  const total = list.length;
  for (let i = 0; i < total; i += 1) {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    const file = list[i];
    const relativePath = fileRelative(file);
    const name = relativePath.split("/").filter(Boolean).pop() || file.name;
    pushFile(name, file.size, relativePath, async () => file);
    if (i % 300 === 0) {
      onProgress(items.length);
      await yieldThread();
    }
  }
  onProgress(items.length);
}

async function walkDir(
  dir: FileSystemDirectoryHandle,
  prefix: string,
  signal: AbortSignal,
  onProgress: (count: number) => void,
) {
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  let cursor: AsyncIterable<[string, FileSystemHandle]>;
  try {
    cursor = dir.entries();
  } catch {
    skippedPlaces += 1;
    return;
  }
  try {
    for await (const [name, handle] of cursor) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      if (!name || name === "." || name === "..") continue;
      const relativePath = prefix ? `${prefix}/${name}` : name;
      if (handle.kind === "directory") {
        try {
          await walkDir(handle as FileSystemDirectoryHandle, relativePath, signal, onProgress);
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") throw error;
          skippedPlaces += 1;
        }
        continue;
      }
      if (handle.kind !== "file") continue;
      try {
        const fileHandle = handle as FileSystemFileHandle;
        const file = await fileHandle.getFile();
        pushFile(file.name || name, file.size, relativePath, () => fileHandle.getFile());
        if (items.length % 200 === 0) {
          onProgress(items.length);
          await yieldThread();
        }
      } catch {
        skippedPlaces += 1;
      }
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    skippedPlaces += 1;
  }
}

export async function collectDirectory(dir: FileSystemDirectoryHandle, signal: AbortSignal, onProgress: (count: number) => void) {
  await walkDir(dir, "", signal, onProgress);
  onProgress(items.length);
}
