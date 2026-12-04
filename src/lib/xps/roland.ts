import type { AppSettings, LibraryId, NodeRecord } from "./types";

export const DEFAULT_SETTINGS: AppSettings = {
  destinations: {
    svz: "ROLAND/SOUND",
    svd: "ROLAND/SOUND",
    wavImport: "IMPORT",
    wavSongList: "SONG LIST",
    backup: "ROLAND/XPS-10X/BACKUP",
  },
  wavMode: "import",
  songListFolder: "SONG1",
};

export const LIBRARY_META: Record<
  LibraryId,
  { title: string; short: string; hint: string }
> = {
  svz: {
    title: "Biblioteca SVZ",
    short: "Timbres",
    hint: "Arquivos .SVZ exportados de um XPS-10X ou XPS-60. No pendrive eles vão para ROLAND/SOUND e entram por UTILITY → IMPORT TONE.",
  },
  sf2: {
    title: "Biblioteca SF2",
    short: "SoundFonts",
    hint: "SoundFonts ficam só neste aparelho. O XPS-10X não importa SF2.",
  },
  svd: {
    title: "Biblioteca SVD",
    short: "Cenas",
    hint: "Arquivos .SVD de cenas. No pendrive eles vão para ROLAND/SOUND e entram por UTILITY → IMPORT SCENE.",
  },
  wav: {
    title: "Biblioteca WAV",
    short: "Samples",
    hint: "WAV para sample import vai para IMPORT. WAV e AIFF do audio player vão para uma subpasta de SONG LIST.",
  },
  custom: {
    title: "Minhas Pastas",
    short: "Organização",
    hint: "Pastas livres para separar culto, show ou ensaio. Na hora de enviar, cada arquivo segue o destino da extensão.",
  },
};

export function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  if (i <= 0 || i === name.length - 1) return "";
  return name.slice(i + 1).toLowerCase();
}

export function libraryForExt(ext: string): LibraryId | "exz" | null {
  if (ext === "svz" || ext === "sf2" || ext === "svd") return ext;
  if (ext === "wav" || ext === "aiff" || ext === "aif") return "wav";
  if (ext === "exz") return "exz";
  return null;
}

export function acceptsExt(library: LibraryId, ext: string): boolean {
  if (library === "custom") return true;
  if (library === "wav") return ext === "wav" || ext === "aiff" || ext === "aif";
  return ext === library;
}

export function normalizeRelPath(input: string): string {
  return input
    .replace(/\\/g, "/")
    .split("/")
    .map((part) => part.trim())
    .filter((part) => part && part !== "." && part !== "..")
    .join("/");
}

export function splitParent(path: string): { dir: string; file: string } {
  const norm = normalizeRelPath(path);
  const i = norm.lastIndexOf("/");
  if (i < 0) return { dir: "", file: norm };
  return { dir: norm.slice(0, i), file: norm.slice(i + 1) };
}

export function isOfficialPath(path: string): boolean {
  const p = normalizeRelPath(path);
  if (p === "IMPORT" || p === "ROLAND/SOUND") return true;
  if (p === "ROLAND/XPS-10X/BACKUP" || p.startsWith("ROLAND/XPS-10X/BACKUP/")) return true;
  if (p === "SONG LIST" || p.startsWith("SONG LIST/")) return true;
  return false;
}

export function sanitizeSongFolder(name: string): string {
  const clean = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9_-]+/g, "")
    .slice(0, 16);
  return clean || "SONG1";
}

export function rolandSafeName(filename: string, maxLen?: number): string {
  const dot = filename.lastIndexOf(".");
  const rawBase = dot > 0 ? filename.slice(0, dot) : filename;
  const rawExt = dot > 0 ? filename.slice(dot) : "";
  let base = rawBase
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const ext = rawExt.replace(/[^A-Za-z0-9.]+/g, "").toLowerCase();
  if (!base) base = "FILE";
  let name = `${base}${ext}`;
  if (maxLen && name.length > maxLen) {
    const room = Math.max(1, maxLen - ext.length);
    name = `${base.slice(0, room)}${ext}`;
  }
  return name;
}

export function nameWarnings(name: string, ext: string): string[] {
  const warnings: string[] = [];
  if (!/^[A-Za-z0-9._-]+$/.test(name)) {
    warnings.push("O manual pede nomes alfanuméricos simples. O teclado pode não listar este arquivo.");
  }
  if ((ext === "wav" || ext === "aiff" || ext === "aif") && name.length > 24) {
    warnings.push("Áudio: o manual limita o nome a 24 caracteres, já com a extensão.");
  }
  if (ext === "sf2") warnings.push("SoundFont permanece no celular. O XPS-10X não importa SF2.");
  return warnings;
}

export function withSuffix(path: string, n: number): string {
  const { dir, file } = splitParent(path);
  const dot = file.lastIndexOf(".");
  const base = dot > 0 ? file.slice(0, dot) : file;
  const ext = dot > 0 ? file.slice(dot) : "";
  const next = `${base} (${n})${ext}`;
  return dir ? `${dir}/${next}` : next;
}

export function relativeDir(nodes: NodeRecord[], node: NodeRecord): string {
  const map = new Map(nodes.map((item) => [item.id, item]));
  const names: string[] = [];
  let parent = node.parentId;
  while (parent) {
    const folder = map.get(parent);
    if (!folder) break;
    names.push(folder.name);
    parent = folder.parentId;
  }
  return names.reverse().join("/");
}

export interface RoutedFile {
  path: string | null;
  reason: string;
  official: boolean;
}

export function routeFile(
  node: Pick<NodeRecord, "name" | "ext">,
  settings: AppSettings,
  opts: { songFolder?: string; safeName?: boolean; relativeDir?: string },
): RoutedFile {
  const limit = node.ext === "wav" || node.ext === "aiff" || node.ext === "aif" ? 24 : undefined;
  const fileName = opts.safeName ? rolandSafeName(node.name, limit) : node.name;

  if (node.ext === "sf2") {
    return { path: null, reason: "SF2 fica no celular. O XPS-10X não importa SoundFont.", official: true };
  }
  if (node.ext === "svz") {
    const dir = normalizeRelPath(settings.destinations.svz);
    return {
      path: `${dir}/${fileName}`,
      reason: "Timbre SVZ → importação de timbres",
      official: isOfficialPath(dir),
    };
  }
  if (node.ext === "svd") {
    const dir = normalizeRelPath(settings.destinations.svd);
    return {
      path: `${dir}/${fileName}`,
      reason: "Cena SVD → importação de cenas",
      official: isOfficialPath(dir),
    };
  }
  if (node.ext === "exz") {
    return { path: fileName, reason: "Expansão EXZ → raiz do pendrive. No teclado, ligue segurando ENTER.", official: true };
  }
  if (node.ext === "aiff" || node.ext === "aif" || (node.ext === "wav" && settings.wavMode === "songlist")) {
    const fallback = opts.songFolder || settings.songListFolder;
    const fromTree = opts.relativeDir?.split("/").filter(Boolean).at(-1);
    const folder = sanitizeSongFolder(fromTree || fallback);
    const base = normalizeRelPath(settings.destinations.wavSongList);
    return {
      path: `${base}/${folder}/${fileName}`,
      reason: node.ext === "wav" ? "WAV do audio player → subpasta de SONG LIST" : "AIFF → subpasta de SONG LIST",
      official: isOfficialPath(base),
    };
  }
  if (node.ext === "wav") {
    const dir = normalizeRelPath(settings.destinations.wavImport);
    return { path: `${dir}/${fileName}`, reason: "Sample WAV → IMPORT", official: isOfficialPath(dir) };
  }
  return { path: null, reason: "Esta extensão não tem destino no XPS-10X.", official: false };
}
