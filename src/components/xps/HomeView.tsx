import { Database, Folder, HardDrive, Smartphone, Usb, Wrench } from "lucide-react";
import { formatBytes } from "@/lib/xps/format";
import { LIBRARY_META } from "@/lib/xps/roland";
import { useXps } from "@/lib/xps/store";
import type { LibraryId } from "@/lib/xps/types";
import { libraryTone, Wordmark } from "./ui";

const TILES: LibraryId[] = ["svz", "sf2", "svd", "wav"];

export function HomeView() {
  const nodes = useXps((state) => state.nodes);
  const backups = useXps((state) => state.backups);
  const usb = useXps((state) => state.usb);
  const quota = useXps((state) => state.quota);
  const openLibrary = useXps((state) => state.openLibrary);
  const setTab = useXps((state) => state.setTab);
  const openUsb = useXps((state) => state.openUsb);
  const openPhoneScan = useXps((state) => state.openPhoneScan);
  const setSheet = useXps((state) => state.setSheet);

  const libraryFiles = nodes.filter((node) => node.scope === "library" && node.kind === "file");
  const backupFiles = nodes.filter((node) => node.scope === "backup" && node.kind === "file");
  const libraryBytes = libraryFiles.reduce((sum, node) => sum + node.size, 0);
  const backupBytes = backupFiles.reduce((sum, node) => sum + node.size, 0);
  const used = libraryBytes + backupBytes;
  const pct = quota?.quota ? Math.min(100, Math.round((used / quota.quota) * 100)) : used ? 8 : 0;

  return (
    <div className="dock-pad flex flex-col px-4 pt-5 md:px-8 md:pt-8 md:pb-10">
      <header className="flex items-start justify-between gap-3">
        <div>
          <div className="md:hidden">
            <Wordmark />
          </div>
          <h1 className="hidden font-display text-4xl tracking-wide md:block">Início</h1>
          <p className="mt-3 text-sm text-muted">Sua biblioteca musical para o Roland XPS-10X</p>
        </div>
        <button
          type="button"
          aria-label="Ferramentas"
          className="grid size-11 place-items-center rounded-2xl bg-surface text-muted"
          onClick={() => setTab("tools")}
        >
          <Wrench className="size-5" />
        </button>
      </header>

      <div className="mt-4 flex items-center gap-2 rounded-full bg-ok/15 px-3 py-2 text-sm text-ok">
        <span className="size-2 rounded-full bg-ok" />
        Offline · tudo neste aparelho
      </div>

      <div className="mt-4">
        <div className="mb-2 flex justify-between text-xs text-muted">
          <span>Biblioteca {formatBytes(libraryBytes)}</span>
          <span>Backups {formatBytes(backupBytes)}</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
          <div className="h-full rounded-full bg-red" style={{ width: `${Math.max(pct, used ? 4 : 0)}%` }} />
        </div>
        <p className="mt-2 text-xs text-muted">
          {quota?.quota
            ? `Espaço do app ${formatBytes(quota.usage)} de ${formatBytes(quota.quota)} disponíveis no aparelho.`
            : "Os arquivos ficam gravados localmente e continuam aqui depois de fechar."}
        </p>
      </div>

      <button
        type="button"
        onClick={() => void openPhoneScan()}
        className="mt-4 flex w-full items-center gap-3 rounded-card bg-surface p-4 text-left ring-1 ring-line active:scale-95"
      >
        <span className="grid size-11 place-items-center rounded-2xl bg-blue/15 text-blue">
          <Smartphone className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">Arquivos do celular</span>
          <span className="block text-sm text-muted">Lista tudo, tira repetidos e separa no confirmar</span>
        </span>
      </button>

      <div className="mt-5 grid grid-cols-2 gap-3">
        {TILES.map((id) => {
          const meta = LIBRARY_META[id];
          const tone = libraryTone(id);
          const Icon = tone.Icon;
          const count = libraryFiles.filter((node) => node.library === id).length;
          return (
            <button
              key={id}
              type="button"
              onClick={() => openLibrary(id)}
              className="flex min-h-32 flex-col items-start justify-between rounded-card bg-surface p-4 text-left ring-1 ring-line active:scale-95"
            >
              <span className={`grid size-11 place-items-center rounded-2xl ${tone.wrap}`}>
                <Icon className="size-5" />
              </span>
              <span>
                <span className="block font-semibold">{meta.title.replace("Biblioteca ", "")}</span>
                <span className="block text-sm text-muted">
                  {meta.short} · {count}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => void openUsb()}
        className={`mt-3 flex w-full items-center gap-3 rounded-card p-4 text-left ring-1 active:scale-95 ${
          usb.phase === "connected" ? "bg-ok/10 ring-ok/40" : "bg-surface ring-line"
        }`}
      >
        <span className={`grid size-11 place-items-center rounded-2xl ${usb.phase === "connected" ? "bg-ok/20 text-ok" : "bg-surface-2 text-muted"}`}>
          <Usb className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{usb.phase === "connected" ? "Pendrive conectado" : usb.phase === "needs-permission" ? "Pendrive aguardando permissão" : "Pendrive USB"}</span>
          <span className="block truncate text-sm text-muted">
            {usb.phase === "connected"
              ? `${usb.label}${usb.free != null ? ` · livre ${formatBytes(usb.free)}` : ""}`
              : "Nenhum volume com acesso liberado"}
          </span>
        </span>
        <span className={`size-2.5 rounded-full ${usb.phase === "connected" ? "bg-ok" : "bg-line"}`} />
      </button>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <button type="button" onClick={() => setTab("backups")} className="flex min-h-28 flex-col items-start justify-between rounded-card bg-surface p-4 text-left ring-1 ring-line active:scale-95">
          <span className="grid size-11 place-items-center rounded-2xl bg-red/15 text-red">
            <Database className="size-5" />
          </span>
          <span>
            <span className="block font-semibold">Meus Backups</span>
            <span className="block text-sm text-muted">{backups.length} salvos</span>
          </span>
        </button>
        <button type="button" onClick={() => openLibrary("custom")} className="flex min-h-28 flex-col items-start justify-between rounded-card bg-surface p-4 text-left ring-1 ring-line active:scale-95">
          <span className="grid size-11 place-items-center rounded-2xl bg-sf2/15 text-sf2">
            <Folder className="size-5" />
          </span>
          <span>
            <span className="block font-semibold">Minhas Pastas</span>
            <span className="block text-sm text-muted">
              {nodes.filter((node) => node.scope === "library" && node.library === "custom" && node.kind === "folder").length} pastas
            </span>
          </span>
        </button>
      </div>

      <button
        type="button"
        onClick={() => setSheet({ type: "new-backup", source: { type: "all" } })}
        className="mt-3 flex h-12 items-center justify-center gap-2 rounded-2xl bg-surface-2 text-sm font-semibold text-fg"
      >
        <HardDrive className="size-4 text-blue" />
        Criar backup de toda a biblioteca
      </button>
    </div>
  );
}
