export type LibraryId = "svz" | "sf2" | "svd" | "wav" | "custom";
export type WavMode = "import" | "songlist";
export type TabId = "home" | "files" | "backups" | "tools" | "midi";
export type SortId = "name" | "ext" | "date";

export interface NodeRecord {
  id: string;
  kind: "folder" | "file";
  name: string;
  parentId: string | null;
  scope: "library" | "backup";
  library: LibraryId | null;
  backupId: string | null;
  ext: string;
  size: number;
  mime: string;
  favorite: boolean;
  sha256: string;
  createdAt: number;
  updatedAt: number;
}

export interface BackupRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export interface Destinations {
  svz: string;
  svd: string;
  wavImport: string;
  wavSongList: string;
  backup: string;
}

export interface AppSettings {
  destinations: Destinations;
  wavMode: WavMode;
  songListFolder: string;
}

export interface Location {
  scope: "library" | "backup";
  library: LibraryId | null;
  backupId: string | null;
  parentId: string | null;
}

export interface QuotaInfo {
  usage: number;
  quota: number;
}
