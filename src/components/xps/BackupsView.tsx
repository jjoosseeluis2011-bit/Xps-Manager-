import { MoreHorizontal, Plus } from "lucide-react";
import { formatBytes, formatDate } from "@/lib/xps/format";
import { useXps } from "@/lib/xps/store";
import { FileBrowser } from "./FilesView";

export function BackupsView() {
  const backups = useXps((state) => state.backups);
  const nodes = useXps((state) => state.nodes);
  const backupId = useXps((state) => state.backupId);
  const openBackup = useXps((state) => state.openBackup);
  const setSheet = useXps((state) => state.setSheet);
  const exportBackup = useXps((state) => state.exportBackup);
  const restoreBackup = useXps((state) => state.restoreBackup);

  if (backupId) return <FileBrowser mode="backup" />;

  const ordered = [...backups].sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <div className="dock-pad px-4 pt-5 md:px-8 md:pt-8">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl tracking-wide">Meus Backups</h1>
          <p className="mt-1 text-sm text-muted">Cópias permanentes no celular, com a estrutura de pastas original.</p>
        </div>
        <span className="rounded-full bg-ok/15 px-3 py-1 text-xs font-semibold text-ok">Local</span>
      </div>

      {!ordered.length && (
        <div className="mt-6 rounded-card bg-surface p-5 ring-1 ring-line">
          <h2 className="text-lg font-semibold">Nenhum backup ainda</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Crie um backup de culto, show ou da biblioteca inteira. Ele fica neste aparelho mesmo sem pendrive e sem internet.
          </p>
        </div>
      )}

      <div className="mt-4 flex flex-col gap-3">
        {ordered.map((backup, index) => {
          const files = nodes.filter((node) => node.backupId === backup.id && node.kind === "file");
          const size = files.reduce((sum, node) => sum + node.size, 0);
          return (
            <article key={backup.id} className="rounded-card bg-surface p-4 ring-1 ring-line">
              <button type="button" className="flex w-full items-start gap-3 text-left" onClick={() => openBackup(backup.id)}>
                <span className="grid size-11 place-items-center rounded-2xl bg-blue/15 font-display text-blue">{String(index + 1).padStart(2, "0")}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{backup.name}</span>
                  <span className="block text-sm text-muted">
                    {formatDate(backup.createdAt)} · {files.length} arquivos · {formatBytes(size)}
                  </span>
                </span>
              </button>
              <div className="mt-3 flex gap-2">
                <button type="button" className="h-11 flex-1 rounded-2xl bg-blue text-sm font-semibold text-white" onClick={() => void restoreBackup(backup.id)}>
                  Restaurar
                </button>
                <button type="button" className="h-11 flex-1 rounded-2xl bg-surface-2 text-sm font-semibold" onClick={() => void exportBackup(backup.id)}>
                  Exportar
                </button>
                <button type="button" aria-label="Mais ações do backup" className="grid size-11 place-items-center rounded-2xl bg-surface-2" onClick={() => setSheet({ type: "backup-menu", id: backup.id })}>
                  <MoreHorizontal className="size-5" />
                </button>
              </div>
            </article>
          );
        })}
      </div>

      <button
        type="button"
        className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-blue font-semibold text-white"
        onClick={() => setSheet({ type: "new-backup", source: { type: "all" } })}
      >
        <Plus className="size-4" />
        Criar novo backup
      </button>
    </div>
  );
}
