import { useEffect, useState } from "react";
import { Copy, FolderInput, Info, Pencil, Send, Smartphone, Star, Trash2, Usb } from "lucide-react";
import { db } from "@/lib/xps/db";
import { formatBytes, formatDateTime } from "@/lib/xps/format";
import { LIBRARY_META, nameWarnings, routeFile } from "@/lib/xps/roland";
import { useXps, type BackupSource } from "@/lib/xps/store";
import type { LibraryId, Location } from "@/lib/xps/types";
import { inspectWav } from "@/lib/xps/wav";
import { Field, Sheet } from "./ui";

function ActionButton({ label, detail, danger, onClick, icon: Icon }: { label: string; detail?: string; danger?: boolean; onClick: () => void; icon: typeof Send }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-3 rounded-2xl px-2 py-3 text-left active:bg-surface-2">
      <span className={`grid size-10 place-items-center rounded-xl ${danger ? "bg-red/15 text-red" : "bg-surface-2 text-fg"}`}>
        <Icon className="size-4" />
      </span>
      <span>
        <span className={`block font-medium ${danger ? "text-red" : ""}`}>{label}</span>
        {detail && <span className="block text-xs text-muted">{detail}</span>}
      </span>
    </button>
  );
}

function ContextSheet({ ids }: { ids: string[] }) {
  const nodes = useXps((state) => state.nodes);
  const settings = useXps((state) => state.settings);
  const setSheet = useXps((state) => state.setSheet);
  const sendSelection = useXps((state) => state.sendSelection);
  const toggleFavorite = useXps((state) => state.toggleFavorite);
  const clearSelection = useXps((state) => state.clearSelection);
  const picked = nodes.filter((node) => ids.includes(node.id));
  if (!picked.length) return null;
  const one = picked.length === 1 ? picked[0] : null;
  const files = picked.filter((node) => node.kind === "file");
  const route = one?.kind === "file" ? routeFile(one, settings, {}) : null;

  return (
    <Sheet title={one ? one.name : `${picked.length} selecionados`} onClose={() => setSheet(null)}>
      <ActionButton
        icon={Send}
        label="Enviar para o pendrive"
        detail={route?.path ? route.path : route?.reason || "Encaminha cada formato para a pasta configurada"}
        onClick={() => void sendSelection(ids)}
      />
      <ActionButton icon={Copy} label="Copiar" detail="Biblioteca, pasta ou backup" onClick={() => setSheet({ type: "picker", mode: "copy", ids })} />
      <ActionButton icon={FolderInput} label="Mover" detail="Reorganiza sem duplicar" onClick={() => setSheet({ type: "picker", mode: "move", ids })} />
      {one && <ActionButton icon={Pencil} label="Renomear" onClick={() => setSheet({ type: "rename", id: one.id })} />}
      {one?.kind === "file" && (
        <ActionButton
          icon={Star}
          label={one.favorite ? "Remover dos favoritos" : "Adicionar aos favoritos"}
          onClick={() => {
            void toggleFavorite(one.id);
            setSheet(null);
          }}
        />
      )}
      {files.length > 1 && (
        <ActionButton
          icon={Star}
          label="Favoritar arquivos"
          onClick={() => {
            for (const file of files) if (!file.favorite) void toggleFavorite(file.id);
            setSheet(null);
            clearSelection();
          }}
        />
      )}
      {one?.kind === "file" && <ActionButton icon={Info} label="Informações do arquivo" onClick={() => setSheet({ type: "info", id: one.id })} />}
      <ActionButton icon={Trash2} label="Excluir" danger onClick={() => setSheet({ type: "delete", ids })} />
    </Sheet>
  );
}

function InfoSheet({ id }: { id: string }) {
  const node = useXps((state) => state.nodes.find((item) => item.id === id));
  const settings = useXps((state) => state.settings);
  const setSheet = useXps((state) => state.setSheet);
  const [wavNote, setWavNote] = useState<string | null>(null);

  useEffect(() => {
    if (!node || node.ext !== "wav") return;
    let alive = true;
    void db.getBlob(node.id).then(async (blob) => {
      const head = await blob.slice(0, Math.min(blob.size, 262144)).arrayBuffer();
      const info = inspectWav(head);
      const spec = [info.sampleRate ? `${info.sampleRate} Hz` : null, info.bits ? `${info.bits} bits` : null, info.channels ? `${info.channels} canais` : null, info.format].filter(Boolean).join(" · ");
      if (alive) setWavNote(`${spec ? `${spec}. ` : ""}${info.notes.join(" ")}`);
    }).catch(() => {
      if (alive) setWavNote("Não foi possível ler o cabeçalho WAV.");
    });
    return () => {
      alive = false;
    };
  }, [node]);

  if (!node) return null;
  const routed = node.kind === "file" ? routeFile(node, settings, {}) : null;
  const warnings = node.kind === "file" ? nameWarnings(node.name, node.ext) : [];
  const rows = [
    ["Tipo", node.kind === "folder" ? "Pasta" : node.ext.toUpperCase() || "Arquivo"],
    ["Tamanho", node.kind === "file" ? formatBytes(node.size) : "—"],
    ["Criado", formatDateTime(node.createdAt)],
    ["Atualizado", formatDateTime(node.updatedAt)],
    ["Favorito", node.favorite ? "Sim" : "Não"],
    ["Destino no XPS-10X", routed?.path || routed?.reason || "Pasta local"],
    ["SHA-256", node.sha256 || "—"],
  ];
  return (
    <Sheet title="Informações" onClose={() => setSheet(null)}>
      <p className="mb-3 break-all font-semibold">{node.name}</p>
      <dl className="flex flex-col gap-3">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="break-all text-sm">{value}</dd>
          </div>
        ))}
      </dl>
      {wavNote && <p className="mt-3 text-sm text-muted">{wavNote}</p>}
      {warnings.map((warning) => (
        <p key={warning} className="mt-2 text-sm text-wav">{warning}</p>
      ))}
    </Sheet>
  );
}

function RenameSheet({ id, backup = false }: { id: string; backup?: boolean }) {
  const node = useXps((state) => state.nodes.find((item) => item.id === id));
  const record = useXps((state) => state.backups.find((item) => item.id === id));
  const renameNode = useXps((state) => state.renameNode);
  const renameBackup = useXps((state) => state.renameBackup);
  const setSheet = useXps((state) => state.setSheet);
  const initial = backup ? record?.name || "" : node?.name || "";
  const [name, setName] = useState(initial);
  return (
    <Sheet title="Renomear" onClose={() => setSheet(null)}>
      <Field label="Nome" value={name} onChange={setName} />
      <p className="mt-2 text-xs text-muted">O conteúdo interno do arquivo não é modificado.</p>
      <button
        type="button"
        className="mt-4 h-12 w-full rounded-2xl bg-blue font-semibold text-white"
        onClick={() => void (backup ? renameBackup(id, name) : renameNode(id, name))}
      >
        Salvar nome
      </button>
    </Sheet>
  );
}

function NewFolderSheet() {
  const [name, setName] = useState("");
  const createFolder = useXps((state) => state.createFolder);
  const setSheet = useXps((state) => state.setSheet);
  return (
    <Sheet title="Nova pasta" onClose={() => setSheet(null)}>
      <Field label="Nome da pasta" value={name} onChange={setName} />
      <button type="button" className="mt-4 h-12 w-full rounded-2xl bg-blue font-semibold text-white" onClick={() => void createFolder(name)}>
        Criar pasta
      </button>
    </Sheet>
  );
}

function DeleteSheet({ ids }: { ids: string[] }) {
  const nodes = useXps((state) => state.nodes);
  const deleteNodes = useXps((state) => state.deleteNodes);
  const setSheet = useXps((state) => state.setSheet);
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
  const count = [...wanted].length;
  const inBackup = nodes.some((node) => ids.includes(node.id) && node.scope === "backup");
  return (
    <Sheet title="Excluir" onClose={() => setSheet(null)}>
      <p className="text-sm leading-relaxed text-muted">
        {inBackup
          ? `Remover ${count} item(ns) deste backup? Os arquivos da biblioteca original permanecem.`
          : `Excluir ${count} item(ns) da biblioteca? Backups já salvos e o pendrive não são alterados.`}
      </p>
      <div className="mt-4 flex gap-2">
        <button type="button" className="h-12 flex-1 rounded-2xl bg-surface-2 font-semibold" onClick={() => setSheet(null)}>
          Cancelar
        </button>
        <button type="button" className="h-12 flex-1 rounded-2xl bg-red font-semibold text-white" onClick={() => void deleteNodes(ids)}>
          Excluir
        </button>
      </div>
    </Sheet>
  );
}

function DestPicker({ mode, ids }: { mode: "move" | "copy"; ids: string[] }) {
  const nodes = useXps((state) => state.nodes);
  const backups = useXps((state) => state.backups);
  const moveNodes = useXps((state) => state.moveNodes);
  const copyNodes = useXps((state) => state.copyNodes);
  const setSheet = useXps((state) => state.setSheet);
  const roots = nodes.filter((node) => ids.includes(node.id));
  const lockedBackup = mode === "move" && roots.every((node) => node.scope === "backup") ? roots[0]?.backupId : null;
  const [place, setPlace] = useState<Location | null>(
    lockedBackup ? { scope: "backup", library: null, backupId: lockedBackup, parentId: null } : null,
  );

  const folders = place
    ? nodes.filter((node) => {
        if (node.kind !== "folder" || node.parentId !== place.parentId) return false;
        if (place.scope === "backup") return node.backupId === place.backupId;
        return node.scope === "library" && node.library === place.library;
      })
    : [];

  const go = () => {
    if (!place) return;
    void (mode === "move" ? moveNodes(ids, place) : copyNodes(ids, place));
  };

  return (
    <Sheet title={mode === "move" ? "Mover para" : "Copiar para"} onClose={() => setSheet(null)}>
      {!place && (
        <div className="flex flex-col gap-2">
          {mode === "copy" && <p className="text-sm text-muted">Copiar para um backup guarda outra cópia no celular, sem mexer no original.</p>}
          {(["svz", "sf2", "svd", "wav", "custom"] as LibraryId[]).map((id) => (
            <button key={id} type="button" className="h-12 rounded-2xl bg-surface-2 px-3 text-left font-medium" onClick={() => setPlace({ scope: "library", library: id, backupId: null, parentId: null })}>
              {LIBRARY_META[id].title}
            </button>
          ))}
          {mode === "copy" &&
            backups.map((backup) => (
              <button key={backup.id} type="button" className="h-12 rounded-2xl bg-surface-2 px-3 text-left font-medium" onClick={() => setPlace({ scope: "backup", library: null, backupId: backup.id, parentId: null })}>
                Backup · {backup.name}
              </button>
            ))}
        </div>
      )}
      {place && (
        <div>
          <button
            type="button"
            className="mb-3 text-sm text-blue"
            onClick={() => {
              if (!place.parentId) {
                if (lockedBackup) return;
                setPlace(null);
                return;
              }
              const parent = nodes.find((node) => node.id === place.parentId);
              setPlace({ ...place, parentId: parent?.parentId ?? null });
            }}
          >
            Voltar
          </button>
          <div className="flex flex-col gap-2">
            {folders.map((folder) => (
              <button key={folder.id} type="button" className="h-12 rounded-2xl bg-surface-2 px-3 text-left" onClick={() => setPlace({ ...place, parentId: folder.id })}>
                {folder.name}
              </button>
            ))}
            {!folders.length && <p className="text-sm text-muted">Nenhuma subpasta aqui.</p>}
          </div>
          <button type="button" className="mt-4 h-12 w-full rounded-2xl bg-blue font-semibold text-white" onClick={go}>
            {mode === "move" ? "Mover para esta pasta" : "Copiar para esta pasta"}
          </button>
        </div>
      )}
    </Sheet>
  );
}

function NewBackupSheet({ source }: { source: BackupSource }) {
  const [name, setName] = useState(source.type === "all" ? "" : "Backup");
  const [kind, setKind] = useState<BackupSource>(source);
  const createBackup = useXps((state) => state.createBackup);
  const setSheet = useXps((state) => state.setSheet);
  const chips = ["Culto", "Show", "Timbres antigos", "Completo", "Experimental"];
  return (
    <Sheet title="Novo backup" onClose={() => setSheet(null)}>
      <Field label="Nome" value={name} onChange={setName} />
      <div className="mt-3 flex flex-wrap gap-2">
        {chips.map((chip) => (
          <button key={chip} type="button" className="h-9 rounded-full bg-surface-2 px-3 text-sm" onClick={() => setName(chip === "Completo" ? "Backup completo" : `Backup ${chip}`)}>
            {chip}
          </button>
        ))}
      </div>
      {source.type === "all" && (
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" className={`h-11 rounded-2xl text-sm font-semibold ${kind.type === "all" ? "bg-blue text-white" : "bg-surface-2"}`} onClick={() => setKind({ type: "all" })}>
            Tudo
          </button>
          <button type="button" className={`h-11 rounded-2xl text-sm font-semibold ${kind.type === "favorites" ? "bg-blue text-white" : "bg-surface-2"}`} onClick={() => setKind({ type: "favorites" })}>
            Favoritos
          </button>
        </div>
      )}
      <p className="mt-3 text-xs text-muted">O backup fica no celular e preserva as pastas. Nada é apagado da biblioteca.</p>
      <button type="button" className="mt-4 h-12 w-full rounded-2xl bg-blue font-semibold text-white" onClick={() => void createBackup(name, kind)}>
        Salvar backup
      </button>
    </Sheet>
  );
}

function TransferOverlay() {
  const transfer = useXps((state) => state.transfer);
  const cancelTransfer = useXps((state) => state.cancelTransfer);
  const downloadPackageAgain = useXps((state) => state.downloadPackageAgain);
  if (!transfer) return null;
  const pct = transfer.bytesTotal ? Math.min(100, Math.round((transfer.bytesDone / transfer.bytesTotal) * 100)) : transfer.phase === "done" ? 100 : 0;
  const steps = [
    { id: "folders", label: "Criando a estrutura de pastas" },
    { id: "copy", label: transfer.mode === "usb" ? "Copiando para o pendrive" : "Montando o pacote" },
    { id: "verify", label: "Verificando a cópia" },
  ] as const;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 md:items-center">
      <div role="dialog" aria-modal="true" aria-label={transfer.title} className="xps-rise w-full max-w-lg rounded-t-3xl bg-bg p-5 pb-8 md:rounded-3xl">
        <h2 className="text-center text-lg font-semibold">{transfer.phase === "running" ? "Enviando arquivos…" : transfer.title}</h2>
        <div className="mt-6 flex items-center justify-center gap-4 text-muted">
          <span className="grid size-16 place-items-center rounded-3xl bg-surface text-fg">
            <Smartphone className="size-7" />
          </span>
          <span className="font-display text-xl text-blue">→</span>
          <span className="grid size-16 place-items-center rounded-3xl bg-surface text-fg">
            <Usb className="size-7" />
          </span>
        </div>
        <p className="mt-5 text-center text-sm text-muted">{transfer.phase === "running" ? "Copiando para o destino do XPS-10X" : transfer.summary}</p>
        <p className="mt-1 truncate text-center font-medium">{transfer.currentName || "Aguardando"}</p>
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-surface-2">
          <div className="h-full rounded-full bg-blue" style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-1 text-center text-sm text-blue">{pct}%</p>
        <ul className="mt-4 flex flex-col gap-2">
          {steps.map((step) => {
            const active = transfer.step === step.id;
            const past = steps.findIndex((item) => item.id === transfer.step) > steps.findIndex((item) => item.id === step.id) || transfer.phase === "done";
            return (
              <li key={step.id} className="flex items-center gap-2 text-sm">
                <span className={`size-2.5 rounded-full ${past ? "bg-ok" : active ? "bg-blue" : "bg-line"}`} />
                <span className={past || active ? "text-fg" : "text-muted"}>{step.label}</span>
              </li>
            );
          })}
          {transfer.logs.slice(-4).map((log, index) => (
            <li key={`${log.text}-${index}`} className={`text-xs ${log.tone === "err" ? "text-red" : "text-muted"}`}>{log.text}</li>
          ))}
        </ul>
        {transfer.phase === "running" ? (
          <button type="button" className="mt-5 h-12 w-full rounded-full border border-red font-semibold text-red" onClick={cancelTransfer}>
            Cancelar
          </button>
        ) : (
          <div className="mt-5 flex gap-2">
            {transfer.mode === "zip" && transfer.phase === "done" && (
              <button type="button" className="h-12 flex-1 rounded-2xl bg-surface-2 font-semibold" onClick={downloadPackageAgain}>
                Baixar de novo
              </button>
            )}
            <button type="button" className="h-12 flex-1 rounded-2xl bg-blue font-semibold text-white" onClick={() => useXps.setState({ transfer: null })}>
              Fechar
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function Overlays() {
  const sheet = useXps((state) => state.sheet);
  const setSheet = useXps((state) => state.setSheet);
  const toasts = useXps((state) => state.toasts);
  const dismissToast = useXps((state) => state.dismissToast);
  const conflict = useXps((state) => state.conflict);
  const nameGate = useXps((state) => state.nameGate);
  const resolveConflict = useXps((state) => state.resolveConflict);
  const resolveNames = useXps((state) => state.resolveNames);
  const deleteBackup = useXps((state) => state.deleteBackup);
  const deleteUsbEntry = useXps((state) => state.deleteUsbEntry);
  const [applyAll, setApplyAll] = useState(false);

  useEffect(() => setApplyAll(false), [conflict?.name]);

  return (
    <>
      {sheet?.type === "context" && <ContextSheet ids={sheet.ids} />}
      {sheet?.type === "info" && <InfoSheet id={sheet.id} />}
      {sheet?.type === "rename" && <RenameSheet id={sheet.id} />}
      {sheet?.type === "rename-backup" && <RenameSheet id={sheet.id} backup />}
      {sheet?.type === "new-folder" && <NewFolderSheet />}
      {sheet?.type === "delete" && <DeleteSheet ids={sheet.ids} />}
      {sheet?.type === "picker" && <DestPicker mode={sheet.mode} ids={sheet.ids} />}
      {sheet?.type === "new-backup" && <NewBackupSheet source={sheet.source} />}
      {sheet?.type === "backup-menu" && (
        <Sheet title="Backup" onClose={() => setSheet(null)}>
          <ActionButton icon={Pencil} label="Renomear" onClick={() => setSheet({ type: "rename-backup", id: sheet.id })} />
          <ActionButton icon={Trash2} label="Excluir backup" danger onClick={() => setSheet({ type: "delete-backup", id: sheet.id })} />
        </Sheet>
      )}
      {sheet?.type === "delete-backup" && (
        <Sheet title="Excluir backup" onClose={() => setSheet(null)}>
          <p className="text-sm text-muted">O backup sai do celular. Os arquivos da biblioteca e o pendrive não são apagados.</p>
          <div className="mt-4 flex gap-2">
            <button type="button" className="h-12 flex-1 rounded-2xl bg-surface-2 font-semibold" onClick={() => setSheet(null)}>Cancelar</button>
            <button type="button" className="h-12 flex-1 rounded-2xl bg-red font-semibold text-white" onClick={() => void deleteBackup(sheet.id)}>Excluir</button>
          </div>
        </Sheet>
      )}
      {sheet?.type === "usb-delete" && (
        <Sheet title="Apagar do pendrive" onClose={() => setSheet(null)}>
          <p className="break-all text-sm text-muted">Remover {sheet.name} só do pendrive? A cópia na biblioteca, se existir, permanece.</p>
          <div className="mt-4 flex gap-2">
            <button type="button" className="h-12 flex-1 rounded-2xl bg-surface-2 font-semibold" onClick={() => setSheet(null)}>Cancelar</button>
            <button type="button" className="h-12 flex-1 rounded-2xl bg-red font-semibold text-white" onClick={() => void deleteUsbEntry(sheet.path)}>Apagar</button>
          </div>
        </Sheet>
      )}

      {nameGate && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 md:items-center">
          <div role="dialog" aria-modal="true" className="w-full max-w-lg rounded-t-3xl bg-surface p-5 md:rounded-3xl">
            <h2 className="text-lg font-semibold">Nomes e o XPS-10X</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Alguns nomes têm acento, espaço ou passam de 24 caracteres. O manual pede caracteres simples. Os arquivos guardados no celular não serão renomeados.
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <button type="button" className="h-12 rounded-2xl bg-blue font-semibold text-white" onClick={() => resolveNames("keep")}>Enviar com o nome original</button>
              <button type="button" className="h-12 rounded-2xl bg-surface-2 font-semibold" onClick={() => resolveNames("safe")}>Nome compatível só no pendrive</button>
              <button type="button" className="h-12 rounded-2xl text-muted" onClick={() => resolveNames("cancel")}>Cancelar</button>
            </div>
          </div>
        </div>
      )}

      {conflict && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 md:items-center">
          <div role="dialog" aria-modal="true" className="w-full max-w-lg rounded-t-3xl bg-surface p-5 md:rounded-3xl">
            <h2 className="text-lg font-semibold">Arquivo já existe</h2>
            <p className="mt-2 break-all text-sm text-muted">{conflict.name} já está no destino. Nada é apagado sem a sua escolha.</p>
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={applyAll} onChange={(event) => setApplyAll(event.target.checked)} />
              Aplicar aos próximos
            </label>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button type="button" className="h-12 rounded-2xl bg-blue font-semibold text-white" onClick={() => resolveConflict("replace", applyAll)}>Substituir</button>
              <button type="button" className="h-12 rounded-2xl bg-surface-2 font-semibold" onClick={() => resolveConflict("keep", applyAll)}>Manter os dois</button>
              <button type="button" className="h-12 rounded-2xl bg-surface-2 font-semibold" onClick={() => resolveConflict("skip", applyAll)}>Ignorar</button>
              <button type="button" className="h-12 rounded-2xl text-red" onClick={() => resolveConflict("cancel", false)}>Cancelar</button>
            </div>
          </div>
        </div>
      )}

      <TransferOverlay />

      <div className="pointer-events-none fixed inset-x-0 top-3 z-[70] flex flex-col items-center gap-2 px-4">
        {toasts.map((toast) => (
          <button
            key={toast.id}
            type="button"
            onClick={() => dismissToast(toast.id)}
            className={`pointer-events-auto max-w-md rounded-2xl px-4 py-3 text-left text-sm shadow-lg ${toast.tone === "err" ? "bg-red text-white" : toast.tone === "ok" ? "bg-ok text-white" : "bg-surface-3 text-fg"}`}
          >
            {toast.text}
          </button>
        ))}
      </div>
    </>
  );
}
