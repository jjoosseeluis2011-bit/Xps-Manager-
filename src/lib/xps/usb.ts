import { sha256 } from "./hash";
import { db } from "./db";
import { normalizeRelPath, splitParent } from "./roland";

export interface UsbEntry {
  name: string;
  kind: "file" | "directory";
  size: number | null;
}

export interface UsbStatusInfo {
  phase: "off" | "connected" | "needs-permission";
  label: string;
  source: "none" | "directory" | "native";
  total: number | null;
  free: number | null;
}

export interface UsbSession {
  source: "directory" | "native";
  label: string;
  list(path: string): Promise<UsbEntry[]>;
  exists(path: string): Promise<boolean>;
  write(path: string, data: Blob): Promise<void>;
  read(path: string): Promise<Blob>;
  remove(path: string): Promise<void>;
  hash(path: string): Promise<string>;
  stat(): Promise<{ total: number | null; free: number | null }>;
}

interface NativeResult {
  ok: boolean;
  data?: unknown;
  error?: string;
}

declare global {
  interface FileSystemDirectoryHandle {
    entries(): AsyncIterable<[string, FileSystemHandle]>;
    queryPermission(descriptor?: { mode?: "read" | "readwrite" }): Promise<PermissionState>;
    requestPermission(descriptor?: { mode?: "read" | "readwrite" }): Promise<PermissionState>;
  }
  interface Window {
    showDirectoryPicker?: (options?: { mode?: "read" | "readwrite"; id?: string }) => Promise<FileSystemDirectoryHandle>;
    XpsNative?: {
      invoke: (id: string, method: string, payload: string) => void;
    };
    __xpsResolve?: (id: string, result: string) => void;
  }
}

const pending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
let session: UsbSession | null = null;
let savedLabel = "";

function ensureNativeHook() {
  if (window.__xpsResolve) return;
  window.__xpsResolve = (id, result) => {
    const waiter = pending.get(id);
    if (!waiter) return;
    pending.delete(id);
    let parsed: NativeResult;
    try {
      parsed = JSON.parse(result) as NativeResult;
    } catch {
      waiter.reject(new Error("Resposta USB inválida."));
      return;
    }
    if (!parsed.ok) waiter.reject(new Error(parsed.error || "Falha no acesso USB."));
    else waiter.resolve(parsed.data);
  };
}

export function nativeCall<T>(method: string, payload?: unknown): Promise<T> {
  if (!window.XpsNative) return Promise.reject(new Error("Camada USB nativa indisponível."));
  ensureNativeHook();
  const id = crypto.randomUUID();
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: (value) => resolve(value as T), reject });
    window.XpsNative?.invoke(id, method, JSON.stringify(payload ?? {}));
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const block = 0x8000;
  for (let i = 0; i < bytes.length; i += block) {
    binary += String.fromCharCode(...bytes.subarray(i, i + block));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function nativeSession(label: string, totals: { total: number | null; free: number | null }): UsbSession {
  return {
    source: "native",
    label,
    async list(path) {
      return nativeCall<UsbEntry[]>("list", { path: normalizeRelPath(path) });
    },
    async exists(path) {
      return nativeCall<boolean>("exists", { path: normalizeRelPath(path) });
    },
    async write(path, data) {
      const transferId = crypto.randomUUID();
      const clean = normalizeRelPath(path);
      await nativeCall("writeBegin", { id: transferId, path: clean, size: data.size });
      const bytes = new Uint8Array(await data.arrayBuffer());
      const chunk = 192 * 1024;
      for (let offset = 0; offset < bytes.length; offset += chunk) {
        await nativeCall("writeChunk", {
          id: transferId,
          data: bytesToBase64(bytes.subarray(offset, Math.min(bytes.length, offset + chunk))),
        });
      }
      await nativeCall("writeEnd", { id: transferId });
    },
    async read(path) {
      const encoded = await nativeCall<string>("read", { path: normalizeRelPath(path) });
      const bytes = base64ToBytes(encoded);
      return new Blob([Uint8Array.from(bytes)]);
    },
    async remove(path) {
      await nativeCall("remove", { path: normalizeRelPath(path) });
    },
    async hash(path) {
      return nativeCall<string>("hash", { path: normalizeRelPath(path) });
    },
    async stat() {
      return nativeCall<{ total: number | null; free: number | null }>("stat").catch(() => totals);
    },
  };
}

async function walkDir(root: FileSystemDirectoryHandle, path: string): Promise<FileSystemDirectoryHandle> {
  const parts = normalizeRelPath(path).split("/").filter(Boolean);
  let current = root;
  for (const part of parts) {
    current = await current.getDirectoryHandle(part);
  }
  return current;
}

function directorySession(handle: FileSystemDirectoryHandle): UsbSession {
  return {
    source: "directory",
    label: handle.name || "Pendrive",
    async list(path) {
      const dir = await walkDir(handle, path);
      const entries: UsbEntry[] = [];
      for await (const [name, child] of dir.entries()) {
        if (child.kind === "directory") {
          entries.push({ name, kind: "directory", size: null });
        } else {
          const file = await (child as FileSystemFileHandle).getFile();
          entries.push({ name, kind: "file", size: file.size });
        }
      }
      entries.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
        return a.name.localeCompare(b.name, "pt", { numeric: true, sensitivity: "base" });
      });
      return entries;
    },
    async exists(path) {
      const { dir, file } = splitParent(path);
      if (!file) return true;
      try {
        const folder = await walkDir(handle, dir);
        await folder.getFileHandle(file);
        return true;
      } catch (error) {
        if (error instanceof DOMException && error.name === "NotFoundError") return false;
        throw error;
      }
    },
    async write(path, data) {
      const { dir, file } = splitParent(path);
      if (!file) throw new Error("Caminho de arquivo inválido.");
      let folder = handle;
      for (const part of dir.split("/").filter(Boolean)) {
        folder = await folder.getDirectoryHandle(part, { create: true });
      }
      const fileHandle = await folder.getFileHandle(file, { create: true });
      const writable = await fileHandle.createWritable();
      try {
        await writable.write(data);
        await writable.close();
      } catch (error) {
        await writable.abort().catch(() => undefined);
        await folder.removeEntry(file).catch(() => undefined);
        throw error;
      }
    },
    async read(path) {
      const { dir, file } = splitParent(path);
      const folder = await walkDir(handle, dir);
      const fileHandle = await folder.getFileHandle(file);
      return fileHandle.getFile();
    },
    async remove(path) {
      const { dir, file } = splitParent(path);
      const folder = await walkDir(handle, dir);
      await folder.removeEntry(file);
    },
    async hash(path) {
      const { dir, file } = splitParent(path);
      const folder = await walkDir(handle, dir);
      const fileHandle = await folder.getFileHandle(file);
      return sha256(await fileHandle.getFile());
    },
    async stat() {
      return { total: null, free: null };
    },
  };
}

export function getUsb(): UsbSession | null {
  return session;
}

export function canPickDirectory(): boolean {
  return typeof window !== "undefined" && "showDirectoryPicker" in window;
}

export function hasNativeBridge(): boolean {
  return typeof window !== "undefined" && !!window.XpsNative;
}

export async function restoreUsb(): Promise<UsbStatusInfo> {
  if (hasNativeBridge()) {
    try {
      const status = await nativeCall<{
        connected: boolean;
        granted: boolean;
        label?: string;
        total?: number | null;
        free?: number | null;
      }>("status");
      if (status.connected && status.granted) {
        const totals = { total: status.total ?? null, free: status.free ?? null };
        session = nativeSession(status.label || "Pendrive USB", totals);
        return { phase: "connected", label: session.label, source: "native", ...totals };
      }
      if (status.connected) {
        return {
          phase: "needs-permission",
          label: status.label || "Pendrive detectado",
          source: "native",
          total: status.total ?? null,
          free: status.free ?? null,
        };
      }
    } catch {
      /* native status is optional until the bridge is ready */
    }
  }

  try {
    const handle = await db.getHandle("usb");
    if (handle) {
      savedLabel = handle.name || "Pendrive";
      const permission = await handle.queryPermission({ mode: "readwrite" });
      if (permission === "granted") {
        session = directorySession(handle);
        return { phase: "connected", label: session.label, source: "directory", total: null, free: null };
      }
      return { phase: "needs-permission", label: savedLabel, source: "directory", total: null, free: null };
    }
  } catch {
    /* ignore restored handle errors */
  }
  session = null;
  return { phase: "off", label: "", source: "none", total: null, free: null };
}

export async function connectUsb(): Promise<UsbStatusInfo> {
  if (hasNativeBridge()) {
    const status = await nativeCall<{
      granted: boolean;
      label?: string;
      total?: number | null;
      free?: number | null;
    }>("requestAccess");
    if (!status.granted) {
      return {
        phase: "needs-permission",
        label: status.label || "Pendrive",
        source: "native",
        total: status.total ?? null,
        free: status.free ?? null,
      };
    }
    const totals = { total: status.total ?? null, free: status.free ?? null };
    session = nativeSession(status.label || "Pendrive USB", totals);
    return { phase: "connected", label: session.label, source: "native", ...totals };
  }

  const restored = await db.getHandle("usb");
  if (restored) {
    const permission = await restored.requestPermission({ mode: "readwrite" });
    if (permission === "granted") {
      session = directorySession(restored);
      return { phase: "connected", label: session.label, source: "directory", total: null, free: null };
    }
  }

  if (!canPickDirectory() || !window.showDirectoryPicker) {
    throw new Error("PICKER_UNAVAILABLE");
  }
  const handle = await window.showDirectoryPicker({ mode: "readwrite", id: "xps-10x-usb" });
  await db.saveHandle("usb", handle);
  session = directorySession(handle);
  return { phase: "connected", label: session.label, source: "directory", total: null, free: null };
}

export async function disconnectUsb(): Promise<void> {
  session = null;
  await db.clearHandle("usb").catch(() => undefined);
}
