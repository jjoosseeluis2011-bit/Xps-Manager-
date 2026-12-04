import { create } from "zustand";
import { db } from "./db";
import { sha256, sha256Blob } from "./hash";
import {
  applyPhoneStatuses,
  collectDirectory,
  collectFileList,
  extFolderName,
  isEntering,
  phoneItems,
  phoneReader,
  phoneSkipped,
  resetPhoneItems,
  type PhonePhase,
  type PhoneProgress,
  type PhoneResult,
} from "./phone-scan";
import {
  LIBRARY_META,
  acceptsExt,
  extOf,
  normalizeRelPath,
  relativeDir,
  routeFile,
  withSuffix,
} from "./roland";
import type { AppSettings, BackupRecord, LibraryId, Location, NodeRecord, QuotaInfo, SortId, TabId } from "./types";
import { DEFAULT_SETTINGS } from "./roland";
import { connectUsb, disconnectUsb, getUsb, restoreUsb, type UsbEntry, type UsbStatusInfo } from "./usb";
import { zipStore } from "./zip";

export type BackupSource =
  | { type: "all" }
  | { type: "favorites" }
  | { type: "library"; library: LibraryId }
  | { type: "nodes"; ids: string[] };

export type SheetState =
  | { type: "context"; ids: string[] }
  | { type: "info"; id: string }
  | { type: "rename"; id: string }
  | { type: "new-folder" }
  | { type: "delete"; ids: string[] }
  | { type: "picker"; mode: "move" | "copy"; ids: string[] }
  | { type: "new-backup"; source: BackupSource }
  | { type: "delete-backup"; id: string }
  | { type: "backup-menu"; id: string }
  | { type: "rename-backup"; id: string }
  | { type: "usb-delete"; path: string; name: string }
  | null;

export interface TransferView {
  title: string;
  phase: "running" | "done" | "error" | "cancelled";
  currentName: string;
  index: number;
  total: number;
  bytesDone: number;
  bytesTotal: number;
  step: "folders" | "copy" | "verify" | "idle";
  logs: { tone: "ok" | "wait" | "err" | "info"; text: string }[];
  mode: "usb" | "zip";
  summary: string;
}

export interface ConflictPrompt {
  name: string;
  folder: string;
}

export interface ToastItem {
  id: string;
  text: string;
  tone: "ok" | "err" | "info";
}

interface XpsState {
  ready: boolean;
  bootError: string | null;
  nodes: NodeRecord[];
  backups: BackupRecord[];
  settings: AppSettings;
  quota: QuotaInfo | null;
  tab: TabId;
  library: LibraryId | null;
  parentId: string | null;
  backupId: string | null;
  backupParentId: string | null;
  query: string;
  sort: SortId;
  favOnly: boolean;
  selected: string[];
  selecting: boolean;
  sheet: SheetState;
  toasts: ToastItem[];
  usb: UsbStatusInfo;
  usbOpen: boolean;
  usbPath: string;
  usbEntries: UsbEntry[];
  usbBusy: boolean;
  transfer: TransferView | null;
  conflict: ConflictPrompt | null;
  nameGate: boolean;
  init: () => Promise<void>;
  setTab: (tab: TabId) => void;
  openLibrary: (library: LibraryId) => void;
  closeLibrary: () => void;
  openFolder: (id: string) => void;
  goUp: () => void;
  openBackup: (id: string) => void;
  closeBackup: () => void;
  openBackupFolder: (id: string) => void;
  backupGoUp: () => void;
  setQuery: (query: string) => void;
  setSort: (sort: SortId) => void;
  toggleFavOnly: () => void;
  toggleSelect: (id: string) => void;
  beginSelect: (id: string) => void;
  clearSelection: () => void;
  toast: (text: string, tone?: ToastItem["tone"]) => void;
  dismissToast: (id: string) => void;
  setSheet: (sheet: SheetState) => void;
  createFolder: (name: string) => Promise<void>;
  renameNode: (id: string, name: string) => Promise<void>;
  deleteNodes: (ids: string[]) => Promise<void>;
  moveNodes: (ids: string[], dest: Location) => Promise<void>;
  copyNodes: (ids: string[], dest: Location) => Promise<void>;
  toggleFavorite: (id: string) => Promise<void>;
  importFiles: (files: File[]) => Promise<void>;
  createBackup: (name: string, source: BackupSource) => Promise<void>;
  renameBackup: (id: string, name: string) => Promise<void>;
  deleteBackup: (id: string) => Promise<void>;
  saveSettings: (settings: AppSettings) => Promise<void>;
  connectVolume: () => Promise<void>;
  disconnectVolume: () => Promise<void>;
  openUsb: () => Promise<void>;
  closeUsb: () => void;
  enterUsb: (name: string) => Promise<void>;
  usbUp: () => Promise<void>;
  refreshUsb: () => Promise<void>;
  importFromUsb: (path: string) => Promise<void>;
  deleteUsbEntry: (path: string) => Promise<void>;
  sendSelection: (ids: string[]) => Promise<void>;
  exportBackup: (id: string) => Promise<void>;
  restoreBackup: (id: string) => Promise<void>;
  cancelTransfer: () => void;
  resolveConflict: (choice: "replace" | "keep" | "skip" | "cancel", all: boolean) => void;
  resolveNames: (choice: "keep" | "safe" | "cancel") => void;
  downloadPackageAgain: () => void;
  phoneOpen: boolean;
  phonePhase: PhonePhase;
  phoneFound: number;
  phoneRootLabel: string;
  phoneCanResume: boolean;
  phoneError: string | null;
  phoneProgress: PhoneProgress | null;
  phoneResult: PhoneResult | null;
  phoneVersion: number;
  phoneSources: number;
  phoneSkipped: number;
  openPhoneScan: () => Promise<void>;
  closePhoneScan: () => void;
  scanPhoneDirectory: (handle: FileSystemDirectoryHandle, mode: "replace" | "add") => Promise<void>;
  scanPhoneFiles: (list: FileList | File[], mode: "replace" | "add") => Promise<void>;
  scanSavedPhone: () => Promise<void>;
  confirmPhoneScan: (includeOthers: boolean) => Promise<void>;
  cancelPhoneWork: () => void;
}

let booting: Promise<void> | null = null;
let signal = { cancelled: false };
let conflictResolve: ((value: { choice: "replace" | "keep" | "skip" | "cancel"; all: boolean }) => void) | null = null;
let nameResolve: ((choice: "keep" | "safe" | "cancel") => void) | null = null;
let lastZip: Blob | null = null;
let lastZipName = "XPS-10X.zip";
let phoneAbort = new AbortController();
let phoneJob = 0;

const emptyUsb: UsbStatusInfo = { phase: "off", label: "", source: "none", total: null, free: null };

function locationOf(node: NodeRecord): Location {
  return {
    scope: node.scope,
    library: node.library,
    backupId: node.backupId,
    parentId: node.parentId,
  };
}

function sameParent(node: NodeRecord, location: Location) {
  if (node.parentId !== location.parentId) return false;
  if (location.scope === "backup") return node.scope === "backup" && node.backupId === location.backupId;
  return node.scope === "library" && node.library === location.library;
}

function descendantsOf(nodes: NodeRecord[], ids: string[]): NodeRecord[] {
  const wanted = new Set(ids);
  let grew = true;
  while (grew) {
    grew = false;
    for (const node of nodes) {
      if (node.parentId && wanted.has(node.parentId) && !wanted.has(node.id)) {
        wanted.add(node.id);
        grew = true;
      }
    }
  }
  return nodes.filter((node) => wanted.has(node.id));
}

function uniqueName(nodes: NodeRecord[], location: Location, name: string, ignoreId?: string) {
  const taken = new Set(
    nodes.filter((node) => sameParent(node, location) && node.id !== ignoreId).map((node) => node.name.toLowerCase()),
  );
  if (!taken.has(name.toLowerCase())) return name;
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  let n = 2;
  while (taken.has(`${base} (${n})${ext}`.toLowerCase())) n += 1;
  return `${base} (${n})${ext}`;
}

function triggerDownload(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function nextPhoneJob() {
  phoneAbort.abort();
  phoneAbort = new AbortController();
  phoneJob += 1;
  return { signal: phoneAbort.signal, job: phoneJob };
}

function phoneRootName(list: FileList | File[]): string {
  const first = list[0];
  if (!first) return "Pasta";
  const relative = (first as File & { webkitRelativePath?: string }).webkitRelativePath || first.name;
  return relative.split("/").filter(Boolean)[0] || "Pasta";
}

function currentLocation(state: XpsState): Location | null {
  if (state.backupId) {
    return { scope: "backup", library: null, backupId: state.backupId, parentId: state.backupParentId };
  }
  if (state.library) {
    return { scope: "library", library: state.library, backupId: null, parentId: state.parentId };
  }
  return null;
}

async function loadInto(set: (partial: Partial<XpsState>) => void) {
  const [nodes, backups, settings] = await Promise.all([db.allNodes(), db.allBackups(), db.getSettings()]);
  let quota: QuotaInfo | null = null;
  if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
    const estimate = await navigator.storage.estimate();
    quota = { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 };
  }
  set({ nodes, backups, settings, quota, ready: true, bootError: null });
}

export const useXps = create<XpsState>((set, get) => {
  const pushToast = (text: string, tone: ToastItem["tone"] = "info") => {
    const id = crypto.randomUUID();
    set({ toasts: [...get().toasts, { id, text, tone }].slice(-4) });
    setTimeout(() => get().dismissToast(id), 4200);
  };

  const fail = (error: unknown, fallback: string) => {
    const message = error instanceof Error ? error.message : fallback;
    if (message === "PICKER_UNAVAILABLE") {
      pushToast("Este navegador não abriu a pasta do pendrive. O envio gera um pacote com as pastas oficiais do XPS-10X.", "info");
      return;
    }
    if (error instanceof DOMException && error.name === "AbortError") return;
    if (error instanceof DOMException && (error.name === "QuotaExceededError" || error.name === "UnknownError")) {
      pushToast("Sem espaço para guardar este arquivo no aparelho.", "err");
      return;
    }
    pushToast(message || fallback, "err");
  };

  const askConflict = (info: ConflictPrompt) =>
    new Promise<{ choice: "replace" | "keep" | "skip" | "cancel"; all: boolean }>((resolve) => {
      conflictResolve = resolve;
      set({ conflict: info });
    });

  const askNames = () =>
    new Promise<"keep" | "safe" | "cancel">((resolve) => {
      nameResolve = resolve;
      set({ nameGate: true });
    });

  const runSend = async (files: NodeRecord[], title: string, songFolder?: string) => {
    if (!files.length) {
      pushToast("Nada para enviar.", "info");
      return;
    }
    const settings = get().settings;
    const nodes = get().nodes;
    const planned: { node: NodeRecord; path: string | null; reason: string; official: boolean }[] = [];
    const needsNameChoice = files.some((file) => {
      const routed = routeFile(file, settings, { songFolder, relativeDir: relativeDir(nodes, file) });
      if (!routed.path) return false;
      return /[^A-Za-z0-9._-]/.test(file.name) || ((file.ext === "wav" || file.ext === "aiff" || file.ext === "aif") && file.name.length > 24);
    });
    let safeName = false;
    if (needsNameChoice) {
      const choice = await askNames();
      if (choice === "cancel") return;
      safeName = choice === "safe";
    }

    const used = new Set<string>();
    for (const node of files) {
      const routed = routeFile(node, settings, {
        safeName,
        songFolder,
        relativeDir: relativeDir(nodes, node),
      });
      let path = routed.path;
      if (path) {
        const base = path;
        let n = 2;
        while (used.has(path.toLowerCase())) {
          path = withSuffix(base, n);
          n += 1;
        }
        used.add(path.toLowerCase());
      }
      planned.push({ node, path, reason: routed.reason, official: routed.official });
    }

    const deliverable = planned.filter((item) => item.path);
    if (!deliverable.length) {
      pushToast(planned[0]?.reason || "Nenhum arquivo pode ir para o pendrive.", "info");
      return;
    }

    signal = { cancelled: false };
    const usb = getUsb();
    const mode = usb ? "usb" : "zip";
    const bytesTotal = deliverable.reduce((sum, item) => sum + item.node.size, 0);
    const pushLog = (tone: TransferView["logs"][number]["tone"], text: string) => {
      const current = get().transfer;
      if (!current) return;
      set({ transfer: { ...current, logs: [...current.logs, { tone, text }].slice(-12) } });
    };
    const patch = (partial: Partial<TransferView>) => {
      const current = get().transfer;
      if (!current) return;
      set({ transfer: { ...current, ...partial } });
    };

    set({
      sheet: null,
      selected: [],
      selecting: false,
      transfer: {
        title,
        phase: "running",
        currentName: "",
        index: 0,
        total: deliverable.length,
        bytesDone: 0,
        bytesTotal,
        step: "folders",
        logs: [{ tone: "info", text: mode === "usb" ? "Pendrive pronto para gravar." : "Sem pasta USB aberta. Vou montar um pacote com a estrutura oficial." }],
        mode,
        summary: "",
      },
    });

    let remembered: "replace" | "keep" | "skip" | null = null;
    const written: { path: string; data: Blob }[] = [];
    let doneCount = 0;
    let skipped = planned.length - deliverable.length;
    let bytesDone = 0;

    try {
      for (const item of planned) {
        if (signal.cancelled) break;
        if (!item.path) {
          pushLog("info", `${item.node.name}: ${item.reason}`);
          continue;
        }
        patch({ currentName: item.node.name, index: doneCount + 1, step: "folders" });
        if (!item.official) {
          pushLog("wait", `Destino fora do manual: ${item.path}. O teclado pode não enxergar.`);
        } else {
          pushLog("ok", `Pasta prevista: ${item.path}`);
        }
        const blob = await db.getBlob(item.node.id);
        const sourceHash = await sha256(blob);
        if (item.node.sha256 && sourceHash !== item.node.sha256) {
          pushLog("err", `${item.node.name}: a cópia local não confere. Nada foi enviado.`);
          skipped += 1;
          continue;
        }

        let dest = item.path;
        if (usb) {
          patch({ step: "copy" });
          if (await usb.exists(dest)) {
            let choice = remembered;
            if (!choice) {
              const answer = await askConflict({ name: dest.split("/").pop() || dest, folder: dest });
              if (answer.all && answer.choice !== "cancel") remembered = answer.choice === "replace" || answer.choice === "keep" || answer.choice === "skip" ? answer.choice : null;
              choice = answer.choice === "cancel" ? null : answer.choice;
              if (answer.choice === "cancel") {
                signal.cancelled = true;
                break;
              }
            }
            if (choice === "skip") {
              pushLog("info", `Ignorado: ${item.node.name}`);
              skipped += 1;
              continue;
            }
            if (choice === "keep") {
              let n = 2;
              let candidate = withSuffix(dest, n);
              while (await usb.exists(candidate)) {
                n += 1;
                candidate = withSuffix(dest, n);
              }
              dest = candidate;
              pushLog("info", `Mantidos os dois: ${dest}`);
            }
          }
          if (signal.cancelled) break;
          await usb.write(dest, blob);
          patch({ step: "verify" });
          const copied = await usb.hash(dest);
          if (copied !== sourceHash) {
            await usb.remove(dest).catch(() => undefined);
            pushLog("err", `${item.node.name}: verificação falhou. A cópia incompleta foi removida.`);
            skipped += 1;
            continue;
          }
          pushLog("ok", `Verificado: ${item.node.name}`);
        } else {
          patch({ step: "copy" });
          written.push({ path: dest, data: blob });
          patch({ step: "verify" });
          pushLog("ok", `Conferido na origem: ${item.node.name}`);
        }
        doneCount += 1;
        bytesDone += item.node.size;
        patch({ bytesDone, index: doneCount });
      }

      if (signal.cancelled) {
        patch({ phase: "cancelled", step: "idle", summary: "Transferência interrompida. Nenhum original foi alterado." });
        pushLog("wait", "Operação cancelada com segurança.");
        return;
      }

      if (!usb) {
        if (!written.length) {
          patch({ phase: "error", step: "idle", summary: "Nenhum arquivo entrou no pacote." });
          return;
        }
        const zip = await zipStore(written);
        lastZip = zip;
        lastZipName = `${title.replace(/[^\w\-]+/g, "_").slice(0, 40) || "XPS-10X"}.zip`;
        triggerDownload(zip, lastZipName);
        pushLog("ok", "Pacote baixado. Copie o conteúdo para a raiz do pendrive formatado no XPS-10X.");
      }

      const summary = usb
        ? `${doneCount} arquivo(s) gravados e verificados. ${skipped ? `${skipped} ignorado(s).` : ""}`
        : `${doneCount} arquivo(s) no pacote, com a estrutura do manual. ${skipped ? `${skipped} ficaram de fora.` : ""}`;
      patch({ phase: doneCount ? "done" : "error", step: "idle", summary, bytesDone });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Falha na transferência.";
      pushLog("err", message);
      patch({
        phase: "error",
        step: "idle",
        summary: "A transferência parou. Os arquivos originais continuam na biblioteca.",
      });
      if (/not found|disconnected|sem permissão|No such/i.test(message)) {
        set({ usb: emptyUsb });
        pushToast("O acesso ao pendrive caiu. Nada da biblioteca foi apagado.", "err");
      }
    }
  };

  return {
    ready: true,
    bootError: null,
    nodes: [],
    backups: [],
    settings: DEFAULT_SETTINGS,
    quota: null,
    tab: "home",
    library: null,
    parentId: null,
    backupId: null,
    backupParentId: null,
    query: "",
    sort: "name",
    favOnly: false,
    selected: [],
    selecting: false,
    sheet: null,
    toasts: [],
    usb: emptyUsb,
    usbOpen: false,
    usbPath: "",
    usbEntries: [],
    usbBusy: false,
    transfer: null,
    conflict: null,
    nameGate: false,
    phoneOpen: false,
    phonePhase: "idle",
    phoneFound: 0,
    phoneRootLabel: "",
    phoneCanResume: false,
    phoneError: null,
    phoneProgress: null,
    phoneResult: null,
    phoneVersion: 0,
    phoneSources: 0,
    phoneSkipped: 0,

    init: () => {
      if (!booting) {
        booting = (async () => {
          try {
            await loadInto(set);
            const usb = await restoreUsb();
            set({ usb });
          } catch (error) {
            booting = null;
            set({
              ready: true,
              bootError: error instanceof Error ? error.message : "Não foi possível abrir a biblioteca.",
            });
          }
        })();
      }
      return booting;
    },

    setTab: (tab) => set({ tab, sheet: null, query: "", favOnly: false, selected: [], selecting: false, usbOpen: false }),
    openLibrary: (library) =>
      set({ tab: "files", library, parentId: null, backupId: null, backupParentId: null, query: "", favOnly: false, selected: [], selecting: false, sheet: null }),
    closeLibrary: () => set({ library: null, parentId: null, query: "", favOnly: false, selected: [], selecting: false }),
    openFolder: (id) => set({ parentId: id, query: "", selected: [], selecting: false }),
    goUp: () => {
      const parent = get().nodes.find((node) => node.id === get().parentId);
      set({ parentId: parent?.parentId ?? null, query: "", selected: [], selecting: false });
    },
    openBackup: (id) =>
      set({ tab: "backups", backupId: id, backupParentId: null, library: null, parentId: null, query: "", selected: [], selecting: false, sheet: null }),
    closeBackup: () => set({ backupId: null, backupParentId: null, query: "", selected: [], selecting: false }),
    openBackupFolder: (id) => set({ backupParentId: id, query: "", selected: [], selecting: false }),
    backupGoUp: () => {
      const parent = get().nodes.find((node) => node.id === get().backupParentId);
      set({ backupParentId: parent?.parentId ?? null, query: "", selected: [], selecting: false });
    },
    setQuery: (query) => set({ query }),
    setSort: (sort) => set({ sort }),
    toggleFavOnly: () => set({ favOnly: !get().favOnly }),
    toggleSelect: (id) => {
      const selected = get().selected.includes(id) ? get().selected.filter((item) => item !== id) : [...get().selected, id];
      set({ selected, selecting: selected.length > 0 });
    },
    beginSelect: (id) => {
      const selected = get().selected.includes(id) ? get().selected : [...get().selected, id];
      set({ selecting: true, selected, sheet: { type: "context", ids: [id] } });
    },
    clearSelection: () => set({ selected: [], selecting: false }),
    toast: pushToast,
    dismissToast: (id) => set({ toasts: get().toasts.filter((toast) => toast.id !== id) }),
    setSheet: (sheet) => set({ sheet }),

    createFolder: async (name) => {
      const location = currentLocation(get());
      const trimmed = name.trim();
      if (!location || !trimmed || trimmed.includes("/") || trimmed.includes("\\")) {
        pushToast("Dê um nome de pasta sem barras.", "err");
        return;
      }
      const unique = uniqueName(get().nodes, location, trimmed);
      const now = Date.now();
      const node: NodeRecord = {
        id: crypto.randomUUID(),
        kind: "folder",
        name: unique,
        parentId: location.parentId,
        scope: location.scope,
        library: location.library,
        backupId: location.backupId,
        ext: "",
        size: 0,
        mime: "",
        favorite: false,
        sha256: "",
        createdAt: now,
        updatedAt: now,
      };
      try {
        await db.putNode(node);
        await loadInto(set);
        set({ sheet: null });
        pushToast(unique === trimmed ? "Pasta criada." : `Pasta criada como “${unique}”.`, "ok");
      } catch (error) {
        fail(error, "Não foi possível criar a pasta.");
      }
    },

    renameNode: async (id, name) => {
      const node = get().nodes.find((item) => item.id === id);
      const trimmed = name.trim();
      if (!node || !trimmed || /[\\/]/.test(trimmed)) {
        pushToast("Nome inválido.", "err");
        return;
      }
      const unique = uniqueName(get().nodes, locationOf(node), trimmed, id);
      try {
        await db.putNode({ ...node, name: unique, updatedAt: Date.now() });
        await loadInto(set);
        set({ sheet: null });
        pushToast("Nome atualizado. O conteúdo do arquivo não mudou.", "ok");
      } catch (error) {
        fail(error, "Não foi possível renomear.");
      }
    },

    deleteNodes: async (ids) => {
      const doomed = descendantsOf(get().nodes, ids);
      try {
        await db.deleteIds(doomed.map((node) => node.id));
        await loadInto(set);
        set({ sheet: null, selected: [], selecting: false });
        pushToast(
          doomed.some((node) => node.scope === "backup")
            ? "Removido do backup. A biblioteca original permanece."
            : "Excluído da biblioteca. Backups e o pendrive não foram alterados.",
          "ok",
        );
      } catch (error) {
        fail(error, "Não foi possível excluir.");
      }
    },

    moveNodes: async (ids, dest) => {
      const nodes = get().nodes;
      const roots = nodes.filter((node) => ids.includes(node.id));
      const moving = descendantsOf(nodes, ids);
      const movingIds = new Set(moving.map((node) => node.id));
      if (!roots.length) return;
      if (dest.parentId && movingIds.has(dest.parentId)) {
        pushToast("Não dá para mover uma pasta para dentro dela mesma.", "err");
        return;
      }
      if (roots.some((node) => node.scope !== dest.scope || (node.scope === "backup" && node.backupId !== dest.backupId))) {
        pushToast("Para levar a outro espaço, use copiar.", "info");
        return;
      }
      if (dest.scope === "library" && dest.library && dest.library !== "custom") {
        if (moving.some((node) => node.kind === "file" && !acceptsExt(dest.library!, node.ext))) {
          pushToast("Essa biblioteca só recebe o formato dela. Use Minhas Pastas para misturar.", "err");
          return;
        }
      }
      try {
        let snapshot = nodes.map((node) => ({ ...node }));
        for (const root of roots) {
          const name = uniqueName(snapshot, dest, root.name, root.id);
          const next = { ...root, name, parentId: dest.parentId, library: dest.scope === "library" ? dest.library : root.library, updatedAt: Date.now() };
          snapshot = snapshot.map((node) => (node.id === root.id ? next : node));
          await db.putNode(next);
        }
        if (dest.scope === "library") {
          for (const node of moving) {
            if (ids.includes(node.id)) continue;
            if (node.library !== dest.library) await db.putNode({ ...node, library: dest.library, updatedAt: Date.now() });
          }
        }
        await loadInto(set);
        set({ sheet: null, selected: [], selecting: false });
        pushToast("Arquivos movidos.", "ok");
      } catch (error) {
        fail(error, "Não foi possível mover.");
      }
    },

    copyNodes: async (ids, dest) => {
      const nodes = get().nodes;
      const roots = nodes.filter((node) => ids.includes(node.id));
      const pool = descendantsOf(nodes, ids);
      if (dest.scope === "library" && dest.library && dest.library !== "custom") {
        if (pool.some((node) => node.kind === "file" && !acceptsExt(dest.library!, node.ext))) {
          pushToast("O destino não aceita todos os formatos selecionados.", "err");
          return;
        }
      }
      if (dest.parentId && new Set(pool.map((node) => node.id)).has(dest.parentId)) {
        pushToast("Não dá para copiar uma pasta para dentro dela mesma.", "err");
        return;
      }
      try {
        const idMap = new Map<string, string>();
        const depth = (node: NodeRecord) => {
          let d = 0;
          let parent = node.parentId;
          const map = new Map(pool.map((item) => [item.id, item]));
          while (parent && map.has(parent)) {
            d += 1;
            parent = map.get(parent)?.parentId ?? null;
          }
          return d;
        };
        const ordered = [...pool].sort((a, b) => depth(a) - depth(b));
        let snapshot = get().nodes;
        for (const node of ordered) {
          const isRoot = roots.some((root) => root.id === node.id);
          const parentId = isRoot ? dest.parentId : node.parentId ? idMap.get(node.parentId) ?? dest.parentId : dest.parentId;
          const target: Location = { ...dest, parentId };
          const name = uniqueName(snapshot, target, node.name);
          const copy: NodeRecord = {
            ...node,
            id: crypto.randomUUID(),
            name,
            parentId,
            scope: dest.scope,
            library: dest.scope === "library" ? dest.library : null,
            backupId: dest.scope === "backup" ? dest.backupId : null,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          idMap.set(node.id, copy.id);
          if (node.kind === "file") {
            const blob = await db.getBlob(node.id);
            await db.putNode(copy, blob.slice(0, blob.size, blob.type));
          } else {
            copy.size = 0;
            copy.sha256 = "";
            copy.ext = "";
            await db.putNode(copy);
          }
          snapshot = [...snapshot, copy];
        }
        await loadInto(set);
        set({ sheet: null, selected: [], selecting: false });
        pushToast("Cópia feita. Os originais continuam no lugar.", "ok");
      } catch (error) {
        fail(error, "Não foi possível copiar.");
      }
    },

    toggleFavorite: async (id) => {
      const node = get().nodes.find((item) => item.id === id);
      if (!node || node.kind !== "file") return;
      try {
        await db.putNode({ ...node, favorite: !node.favorite, updatedAt: Date.now() });
        await loadInto(set);
        pushToast(node.favorite ? "Removido dos favoritos." : "Adicionado aos favoritos.", "ok");
      } catch (error) {
        fail(error, "Não foi possível atualizar o favorito.");
      }
    },

    importFiles: async (files) => {
      const location = currentLocation(get());
      if (!location) return;
      let imported = 0;
      let skipped = 0;
      const folderIds = new Map<string, string | null>([["", location.parentId]]);
      try {
        for (const file of files) {
          const relative = (file.webkitRelativePath || file.name).split("/").filter(Boolean);
          const fileName = relative.pop() || file.name;
          const ext = extOf(fileName);
          if (location.scope === "library" && location.library && location.library !== "custom" && !acceptsExt(location.library, ext)) {
            skipped += 1;
            continue;
          }
          let parentKey = "";
          let parentId = location.parentId;
          for (const folderName of relative) {
            const nextKey = parentKey ? `${parentKey}/${folderName}` : folderName;
            const known = folderIds.get(nextKey);
            if (known !== undefined) {
              parentId = known;
              parentKey = nextKey;
              continue;
            }
            const folderLocation: Location = { ...location, parentId };
            const unique = uniqueName(get().nodes, folderLocation, folderName);
            const now = Date.now();
            const folder: NodeRecord = {
              id: crypto.randomUUID(),
              kind: "folder",
              name: unique,
              parentId,
              scope: location.scope,
              library: location.library,
              backupId: location.backupId,
              ext: "",
              size: 0,
              mime: "",
              favorite: false,
              sha256: "",
              createdAt: now,
              updatedAt: now,
            };
            await db.putNode(folder);
            set({ nodes: [...get().nodes, folder] });
            folderIds.set(nextKey, folder.id);
            parentId = folder.id;
            parentKey = nextKey;
          }
          const fileLocation: Location = { ...location, parentId };
          const unique = uniqueName(get().nodes, fileLocation, fileName);
          const hash = await sha256(file);
          const now = Date.now();
          const node: NodeRecord = {
            id: crypto.randomUUID(),
            kind: "file",
            name: unique,
            parentId,
            scope: location.scope,
            library: location.library,
            backupId: location.backupId,
            ext,
            size: file.size,
            mime: file.type || "application/octet-stream",
            favorite: false,
            sha256: hash,
            createdAt: now,
            updatedAt: now,
          };
          await db.putNode(node, file);
          set({ nodes: [...get().nodes, node] });
          imported += 1;
        }
        await loadInto(set);
        if (!imported) pushToast("Nenhum arquivo desse formato foi importado.", "info");
        else pushToast(`${imported} arquivo(s) guardado(s) no aparelho.${skipped ? ` ${skipped} ignorado(s) por formato.` : ""}`, "ok");
      } catch (error) {
        await loadInto(set).catch(() => undefined);
        fail(error, "A importação parou. O que já entrou foi preservado.");
      }
    },

    createBackup: async (name, source) => {
      const trimmed = name.trim();
      if (!trimmed) {
        pushToast("Dê um nome ao backup.", "err");
        return;
      }
      const backup: BackupRecord = { id: crypto.randomUUID(), name: trimmed, createdAt: Date.now(), updatedAt: Date.now() };
      const libraryNodes = get().nodes.filter((node) => node.scope === "library");
      let seed: NodeRecord[] = [];
      if (source.type === "all") seed = libraryNodes;
      else if (source.type === "favorites") seed = libraryNodes.filter((node) => node.kind === "file" && node.favorite);
      else if (source.type === "library") seed = libraryNodes.filter((node) => node.library === source.library);
      else seed = descendantsOf(libraryNodes, source.ids).filter((node) => node.scope === "library");

      const map = new Map(libraryNodes.map((node) => [node.id, node]));
      const include = new Set(seed.map((node) => node.id));
      if (source.type !== "favorites") {
        for (const node of seed) {
          let parent = node.parentId;
          while (parent) {
            include.add(parent);
            parent = map.get(parent)?.parentId ?? null;
          }
        }
      }
      const subset = libraryNodes.filter((node) => include.has(node.id) && (source.type === "favorites" ? node.kind === "file" : true));
      if (!subset.some((node) => node.kind === "file")) {
        pushToast("Não há arquivos para este backup.", "info");
        return;
      }
      try {
        await db.putBackup(backup);
        const cloneFile = async (node: NodeRecord, parentId: string | null) => {
          const copy: NodeRecord = {
            ...node,
            id: crypto.randomUUID(),
            parentId,
            scope: "backup",
            library: null,
            backupId: backup.id,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          const blob = await db.getBlob(node.id);
          await db.putNode(copy, blob.slice(0, blob.size, blob.type));
        };
        const cloneTree = async (group: NodeRecord[], rootParent: string | null) => {
          const ids = new Set(group.map((node) => node.id));
          const idMap = new Map<string, string>();
          const depth = (node: NodeRecord) => {
            let d = 0;
            let parent = node.parentId;
            const local = new Map(group.map((item) => [item.id, item]));
            while (parent && local.has(parent)) {
              d += 1;
              parent = local.get(parent)?.parentId ?? null;
            }
            return d;
          };
          const folders = group.filter((node) => node.kind === "folder").sort((a, b) => depth(a) - depth(b));
          for (const folder of folders) {
            const id = crypto.randomUUID();
            idMap.set(folder.id, id);
            const parentId = folder.parentId && ids.has(folder.parentId) ? idMap.get(folder.parentId) ?? rootParent : rootParent;
            await db.putNode({
              ...folder,
              id,
              parentId,
              scope: "backup",
              library: null,
              backupId: backup.id,
              size: 0,
              ext: "",
              sha256: "",
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
          }
          for (const file of group.filter((node) => node.kind === "file")) {
            const parentId = file.parentId && ids.has(file.parentId) ? idMap.get(file.parentId) ?? rootParent : rootParent;
            await cloneFile(file, parentId);
          }
        };

        if (source.type === "all") {
          const libs: LibraryId[] = ["svz", "sf2", "svd", "wav", "custom"];
          for (const lib of libs) {
            const group = subset.filter((node) => node.library === lib);
            if (!group.some((node) => node.kind === "file")) continue;
            const rootId = crypto.randomUUID();
            await db.putNode({
              id: rootId,
              kind: "folder",
              name: LIBRARY_META[lib].short,
              parentId: null,
              scope: "backup",
              library: null,
              backupId: backup.id,
              ext: "",
              size: 0,
              mime: "",
              favorite: false,
              sha256: "",
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
            await cloneTree(group, rootId);
          }
        } else if (source.type === "favorites") {
          for (const file of subset) await cloneFile(file, null);
        } else {
          await cloneTree(subset, null);
        }
        await loadInto(set);
        set({ sheet: null, tab: "backups", backupId: backup.id, backupParentId: null, library: null });
        pushToast("Backup guardado neste aparelho.", "ok");
      } catch (error) {
        fail(error, "Não foi possível criar o backup.");
      }
    },

    renameBackup: async (id, name) => {
      const backup = get().backups.find((item) => item.id === id);
      const trimmed = name.trim();
      if (!backup || !trimmed) return;
      try {
        await db.putBackup({ ...backup, name: trimmed, updatedAt: Date.now() });
        await loadInto(set);
        set({ sheet: null });
        pushToast("Backup renomeado.", "ok");
      } catch (error) {
        fail(error, "Não foi possível renomear o backup.");
      }
    },

    deleteBackup: async (id) => {
      const ids = get().nodes.filter((node) => node.backupId === id).map((node) => node.id);
      try {
        await db.deleteIds(ids);
        await db.deleteBackupRecord(id);
        await loadInto(set);
        set({ sheet: null, backupId: get().backupId === id ? null : get().backupId, selected: [] });
        pushToast("Backup excluído. A biblioteca continua intacta.", "ok");
      } catch (error) {
        fail(error, "Não foi possível excluir o backup.");
      }
    },

    saveSettings: async (settings) => {
      const next: AppSettings = {
        ...settings,
        destinations: {
          svz: normalizeRelPath(settings.destinations.svz),
          svd: normalizeRelPath(settings.destinations.svd),
          wavImport: normalizeRelPath(settings.destinations.wavImport),
          wavSongList: normalizeRelPath(settings.destinations.wavSongList),
          backup: normalizeRelPath(settings.destinations.backup),
        },
        songListFolder: settings.songListFolder.trim() || "SONG1",
      };
      try {
        await db.putSettings(next);
        await loadInto(set);
        pushToast("Destinos atualizados. Nenhuma pasta do pendrive foi apagada.", "ok");
      } catch (error) {
        fail(error, "Não foi possível salvar.");
      }
    },

    connectVolume: async () => {
      try {
        const usb = await connectUsb();
        set({ usb });
        if (usb.phase === "connected") {
          pushToast(`Acesso concedido: ${usb.label}.`, "ok");
          if (get().usbOpen) await get().refreshUsb();
        } else pushToast("Permissão do volume ainda não foi concedida.", "info");
      } catch (error) {
        fail(error, "Não foi possível acessar o pendrive.");
      }
    },

    disconnectVolume: async () => {
      signal.cancelled = true;
      await disconnectUsb();
      set({ usb: emptyUsb, usbEntries: [], usbPath: "", usbOpen: false });
      pushToast("Acesso ao pendrive liberado. A biblioteca local permanece.", "info");
    },

    openUsb: async () => {
      set({ usbOpen: true, tab: "tools" });
      if (get().usb.phase !== "connected") return;
      await get().refreshUsb();
    },
    closeUsb: () => set({ usbOpen: false }),
    enterUsb: async (name) => {
      const next = get().usbPath ? `${get().usbPath}/${name}` : name;
      set({ usbPath: next });
      await get().refreshUsb();
    },
    usbUp: async () => {
      const parts = get().usbPath.split("/").filter(Boolean);
      parts.pop();
      set({ usbPath: parts.join("/") });
      await get().refreshUsb();
    },
    refreshUsb: async () => {
      const usb = getUsb();
      if (!usb) {
        set({ usbEntries: [], usbBusy: false });
        return;
      }
      set({ usbBusy: true });
      try {
        const [entries, stat] = await Promise.all([usb.list(get().usbPath), usb.stat()]);
        set({
          usbEntries: entries,
          usbBusy: false,
          usb: { ...get().usb, phase: "connected", label: usb.label, source: usb.source, total: stat.total, free: stat.free },
        });
      } catch (error) {
        set({ usbBusy: false, usbEntries: [], usb: emptyUsb });
        fail(error, "Não consegui ler o pendrive. Ele pode ter sido removido.");
      }
    },

    importFromUsb: async (path) => {
      const usb = getUsb();
      if (!usb) return;
      try {
        const name = path.split("/").pop() || "arquivo";
        const ext = extOf(name);
        const blob = await usb.read(path);
        const hash = await sha256(blob);
        const library = ext === "svz" || ext === "sf2" || ext === "svd" ? ext : ext === "wav" || ext === "aiff" || ext === "aif" ? "wav" : "custom";
        const location: Location = { scope: "library", library, backupId: null, parentId: null };
        const unique = uniqueName(get().nodes, location, name);
        const now = Date.now();
        const node: NodeRecord = {
          id: crypto.randomUUID(),
          kind: "file",
          name: unique,
          parentId: null,
          scope: "library",
          library,
          backupId: null,
          ext,
          size: blob.size,
          mime: blob.type || "application/octet-stream",
          favorite: false,
          sha256: hash,
          createdAt: now,
          updatedAt: now,
        };
        await db.putNode(node, blob);
        await loadInto(set);
        pushToast(`${unique} copiado para a biblioteca. O pendrive não foi alterado.`, "ok");
      } catch (error) {
        fail(error, "Não foi possível copiar do pendrive.");
      }
    },

    deleteUsbEntry: async (path) => {
      const usb = getUsb();
      if (!usb) return;
      try {
        await usb.remove(path);
        set({ sheet: null });
        await get().refreshUsb();
        pushToast("Arquivo removido do pendrive.", "ok");
      } catch (error) {
        fail(error, "Não foi possível apagar no pendrive.");
      }
    },

    sendSelection: async (ids) => {
      const files = descendantsOf(get().nodes, ids).filter((node) => node.kind === "file");
      await runSend(files, "Enviando arquivos");
    },
    exportBackup: async (id) => {
      const backup = get().backups.find((item) => item.id === id);
      const files = get().nodes.filter((node) => node.backupId === id && node.kind === "file");
      await runSend(files, backup ? `Exportar ${backup.name}` : "Exportar backup", backup?.name);
    },
    restoreBackup: async (id) => {
      const backup = get().backups.find((item) => item.id === id);
      const files = get().nodes.filter((node) => node.backupId === id && node.kind === "file");
      await runSend(files, backup ? `Restaurar ${backup.name}` : "Restaurar backup", backup?.name);
    },
    cancelTransfer: () => {
      signal.cancelled = true;
      if (conflictResolve) {
        const resolve = conflictResolve;
        conflictResolve = null;
        set({ conflict: null });
        resolve({ choice: "cancel", all: false });
      }
    },
    resolveConflict: (choice, all) => {
      const resolve = conflictResolve;
      conflictResolve = null;
      set({ conflict: null });
      resolve?.({ choice, all });
    },
    resolveNames: (choice) => {
      const resolve = nameResolve;
      nameResolve = null;
      set({ nameGate: false });
      resolve?.(choice);
    },
    downloadPackageAgain: () => {
      if (!lastZip) {
        pushToast("Não há pacote recente para baixar.", "info");
        return;
      }
      triggerDownload(lastZip, lastZipName);
    },

    openPhoneScan: async () => {
      let label = "";
      let canResume = false;
      try {
        const handle = await db.getHandle("phone");
        if (handle) {
          label = handle.name;
          const permission = await handle.queryPermission({ mode: "read" });
          canResume = permission === "granted" || permission === "prompt";
        }
      } catch {
        canResume = false;
      }
      phoneAbort.abort();
      resetPhoneItems();
      set({
        phoneOpen: true,
        phonePhase: "idle",
        phoneFound: 0,
        phoneRootLabel: label,
        phoneCanResume: canResume,
        phoneError: null,
        phoneProgress: null,
        phoneResult: null,
        phoneSources: 0,
        phoneSkipped: 0,
        phoneVersion: get().phoneVersion + 1,
        sheet: null,
        usbOpen: false,
      });
    },

    closePhoneScan: () => {
      phoneAbort.abort();
      resetPhoneItems();
      set({
        phoneOpen: false,
        phonePhase: "idle",
        phoneFound: 0,
        phoneError: null,
        phoneProgress: null,
        phoneResult: null,
        phoneSources: 0,
        phoneSkipped: 0,
        phoneVersion: get().phoneVersion + 1,
      });
    },

    scanPhoneDirectory: async (handle, mode) => {
      await runPhoneCollect(mode, handle.name || "Pasta", async (signal, onProgress) => {
        if (mode === "replace") {
          try {
            await db.saveHandle("phone", handle);
          } catch {
            // a leitura segue mesmo se o navegador não guardar a pasta
          }
        }
        await collectDirectory(handle, signal, onProgress);
      });
    },

    scanPhoneFiles: async (list, mode) => {
      await runPhoneCollect(mode, phoneRootName(list), async (signal, onProgress) => {
        await collectFileList(list, signal, onProgress);
      });
    },

    scanSavedPhone: async () => {
      try {
        const handle = await db.getHandle("phone");
        if (!handle) {
          set({ phoneError: "Nenhuma pasta liberada ainda. Escolha o armazenamento do celular." });
          return;
        }
        const permission = await handle.requestPermission({ mode: "read" });
        if (permission !== "granted") {
          set({ phoneCanResume: false, phoneError: "O celular não liberou essa pasta. Escolha de novo." });
          return;
        }
        await get().scanPhoneDirectory(handle, "replace");
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        set({ phoneError: error instanceof Error ? error.message : "Não foi possível abrir a pasta liberada." });
      }
    },

    confirmPhoneScan: async (includeOthers) => {
      if (get().phonePhase !== "review") return;
      const queue = phoneItems().filter((item) => isEntering(item, includeOthers));
      if (!queue.length) {
        pushToast("Não há arquivo novo para separar.", "info");
        return;
      }
      const { signal } = nextPhoneJob();
      const counts = { svz: 0, sf2: 0, svd: 0, wav: 0, custom: 0 };
      const nodes = get().nodes.slice();
      const folders = new Map<string, string>();
      let imported = 0;
      let failed = 0;
      let stopped = false;
      let note = "";
      set({ phonePhase: "importing", phoneError: null, phoneProgress: { index: 0, total: queue.length, name: queue[0].name } });

      const ensureExtFolder = async (ext: string) => {
        const folderName = extFolderName(ext);
        const cached = folders.get(folderName);
        if (cached) return cached;
        const found = nodes.find(
          (node) =>
            node.kind === "folder" &&
            node.scope === "library" &&
            node.library === "custom" &&
            node.parentId === null &&
            node.name.toLowerCase() === folderName.toLowerCase(),
        );
        if (found) {
          folders.set(folderName, found.id);
          return found.id;
        }
        const now = Date.now();
        const folder: NodeRecord = {
          id: crypto.randomUUID(),
          kind: "folder",
          name: folderName,
          parentId: null,
          scope: "library",
          library: "custom",
          backupId: null,
          ext: "",
          size: 0,
          mime: "",
          favorite: false,
          sha256: "",
          createdAt: now,
          updatedAt: now,
        };
        await db.putNode(folder);
        nodes.push(folder);
        folders.set(folderName, folder.id);
        return folder.id;
      };

      try {
        for (let index = 0; index < queue.length; index += 1) {
          if (signal.aborted) {
            stopped = true;
            note = "Parou no meio. O que já entrou ficou salvo.";
            break;
          }
          const item = queue[index];
          if (index % 5 === 0 || index === queue.length - 1) {
            set({ phoneProgress: { index: index + 1, total: queue.length, name: item.name } });
          }
          try {
            const read = phoneReader(item.id);
            if (!read) throw new Error("Arquivo indisponível.");
            const blob = await read();
            const parentId = item.bucket === "custom" ? await ensureExtFolder(item.ext) : null;
            const location: Location = { scope: "library", library: item.bucket, backupId: null, parentId };
            const unique = uniqueName(nodes, location, item.name);
            const now = Date.now();
            const hash = await sha256Blob(blob);
            const node: NodeRecord = {
              id: crypto.randomUUID(),
              kind: "file",
              name: unique,
              parentId,
              scope: "library",
              library: item.bucket,
              backupId: null,
              ext: item.ext,
              size: blob.size,
              mime: blob.type || "application/octet-stream",
              favorite: false,
              sha256: hash,
              createdAt: now,
              updatedAt: now,
            };
            await db.putNode(node, blob);
            nodes.push(node);
            imported += 1;
            counts[item.bucket] += 1;
          } catch (error) {
            failed += 1;
            const quota = error instanceof DOMException && (error.name === "QuotaExceededError" || error.name === "UnknownError");
            if (quota) {
              stopped = true;
              note = "O espaço do app acabou. O que já entrou ficou salvo.";
              break;
            }
          }
        }
      } finally {
        await loadInto(set).catch(() => undefined);
      }

      if (!note && failed) note = `${failed} arquivo(s) não entraram. O resto foi separado.`;
      if (!note && stopped) note = "Parou no meio. O que já entrou ficou salvo.";
      if (!note) note = "Cada formato foi para a biblioteca certa.";
      resetPhoneItems();
      set({
        phonePhase: "done",
        phoneProgress: null,
        phoneVersion: get().phoneVersion + 1,
        phoneResult: { imported, failed, stopped, note, ...counts },
      });
      pushToast(imported ? `${imported} arquivo(s) separados nas bibliotecas.` : "Nenhum arquivo entrou.", imported ? "ok" : "info");
    },

    cancelPhoneWork: () => {
      const phase = get().phonePhase;
      phoneAbort.abort();
      if (phase === "scanning") {
        resetPhoneItems();
        set({
          phonePhase: "idle",
          phoneFound: 0,
          phoneProgress: null,
          phoneSources: 0,
          phoneSkipped: 0,
          phoneVersion: get().phoneVersion + 1,
        });
      }
    },
  };

  async function runPhoneCollect(
    mode: "replace" | "add",
    label: string,
    collect: (signal: AbortSignal, onProgress: (count: number) => void) => Promise<void>,
  ) {
    const { signal, job } = nextPhoneJob();
    if (mode === "replace") resetPhoneItems();
    set({
      phonePhase: "scanning",
      phoneError: null,
      phoneResult: null,
      phoneFound: mode === "replace" ? 0 : phoneItems().length,
      phoneRootLabel: mode === "replace" ? label : get().phoneRootLabel,
      phoneSources: mode === "replace" ? 1 : get().phoneSources + 1,
      phoneCanResume: mode === "replace" ? get().phoneCanResume : get().phoneCanResume,
    });
    try {
      await collect(signal, (count) => {
        if (job !== phoneJob) return;
        set({ phoneFound: count });
      });
      if (job !== phoneJob || signal.aborted) return;
      applyPhoneStatuses(get().nodes.filter((node) => node.scope === "library" && node.kind === "file"));
      set({
        phonePhase: "review",
        phoneFound: phoneItems().length,
        phoneSkipped: phoneSkipped(),
        phoneVersion: get().phoneVersion + 1,
        phoneCanResume: true,
      });
    } catch (error) {
      if (job !== phoneJob || signal.aborted) return;
      if (error instanceof DOMException && error.name === "AbortError") return;
      const message = error instanceof Error ? error.message : "Não foi possível ler a pasta.";
      set({
        phonePhase: phoneItems().length ? "review" : "idle",
        phoneError: message,
        phoneFound: phoneItems().length,
        phoneVersion: get().phoneVersion + 1,
      });
      pushToast(message, "err");
    }
  }
});
