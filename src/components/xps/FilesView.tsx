import { useMemo, useRef } from "react";
import { ArrowLeft, Check, FolderPlus, MoreVertical, Search, Smartphone, Star, Upload } from "lucide-react";
import { cn } from "@/lib/cn";
import { formatBytes, formatDate } from "@/lib/xps/format";
import { LIBRARY_META } from "@/lib/xps/roland";
import { useXps } from "@/lib/xps/store";
import type { LibraryId, NodeRecord } from "@/lib/xps/types";
import { libraryTone, useLongPress, ExtIcon } from "./ui";

function Row({ node, path }: { node: NodeRecord; path?: string }) {
  const selecting = useXps((state) => state.selecting);
  const selected = useXps((state) => state.selected.includes(node.id));
  const toggleSelect = useXps((state) => state.toggleSelect);
  const beginSelect = useXps((state) => state.beginSelect);
  const openFolder = useXps((state) => state.openFolder);
  const openBackupFolder = useXps((state) => state.openBackupFolder);
  const backupId = useXps((state) => state.backupId);
  const setSheet = useXps((state) => state.setSheet);
  const press = useLongPress(() => beginSelect(node.id));

  return (
    <div
      className={cn(
        "flex w-full items-center gap-1 rounded-2xl px-2 py-1",
        selected ? "bg-blue/15 ring-1 ring-blue" : "",
      )}
      {...press.bind}
    >
      <button
        type="button"
        onClick={() => {
          if (press.consumed()) return;
          if (selecting) {
            toggleSelect(node.id);
            return;
          }
          if (node.kind === "folder") {
            if (backupId) openBackupFolder(node.id);
            else openFolder(node.id);
            return;
          }
          setSheet({ type: "info", id: node.id });
        }}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl py-1 text-left"
      >
        {selecting && (
          <span className={cn("grid size-6 shrink-0 place-items-center rounded-full border", selected ? "border-blue bg-blue text-white" : "border-line")}>
            {selected && <Check className="size-3.5" />}
          </span>
        )}
        <ExtIcon ext={node.ext} kind={node.kind} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1">
            <span className="truncate font-medium">{node.name}</span>
            {node.favorite && <Star className="size-3.5 shrink-0 fill-wav text-wav" />}
          </span>
          <span className="block truncate text-xs text-muted">
            {node.kind === "folder" ? "Pasta" : `${node.ext.toUpperCase() || "ARQUIVO"} · ${formatBytes(node.size)} · ${formatDate(node.updatedAt)}`}
            {path ? ` · ${path}` : ""}
          </span>
        </span>
      </button>
      <button
        type="button"
        aria-label={`Ações de ${node.name}`}
        className="grid size-11 shrink-0 place-items-center rounded-2xl text-muted"
        onClick={() => setSheet({ type: "context", ids: [node.id] })}
      >
        <MoreVertical className="size-5" />
      </button>
    </div>
  );
}

export function FileBrowser({ mode }: { mode: "library" | "backup" }) {
  const nodes = useXps((state) => state.nodes);
  const library = useXps((state) => state.library);
  const parentId = useXps((state) => state.parentId);
  const backupId = useXps((state) => state.backupId);
  const backupParentId = useXps((state) => state.backupParentId);
  const backups = useXps((state) => state.backups);
  const query = useXps((state) => state.query);
  const sort = useXps((state) => state.sort);
  const favOnly = useXps((state) => state.favOnly);
  const setQuery = useXps((state) => state.setQuery);
  const setSort = useXps((state) => state.setSort);
  const toggleFavOnly = useXps((state) => state.toggleFavOnly);
  const selecting = useXps((state) => state.selecting);
  const selected = useXps((state) => state.selected);
  const clearSelection = useXps((state) => state.clearSelection);
  const setSheet = useXps((state) => state.setSheet);
  const goUp = useXps((state) => state.goUp);
  const backupGoUp = useXps((state) => state.backupGoUp);
  const closeLibrary = useXps((state) => state.closeLibrary);
  const closeBackup = useXps((state) => state.closeBackup);
  const importFiles = useXps((state) => state.importFiles);
  const sendSelection = useXps((state) => state.sendSelection);
  const fileRef = useRef<HTMLInputElement>(null);
  const dirRef = useRef<HTMLInputElement>(null);

  const activeParent = mode === "backup" ? backupParentId : parentId;
  const scopeNodes = useMemo(() => {
    if (mode === "backup") return nodes.filter((node) => node.backupId === backupId);
    return nodes.filter((node) => node.scope === "library" && node.library === library);
  }, [nodes, mode, backupId, library]);

  const crumbs = useMemo(() => {
    const map = new Map(scopeNodes.map((node) => [node.id, node]));
    const chain: NodeRecord[] = [];
    let cursor = activeParent;
    while (cursor) {
      const node = map.get(cursor);
      if (!node) break;
      chain.push(node);
      cursor = node.parentId;
    }
    return chain.reverse();
  }, [scopeNodes, activeParent]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = scopeNodes;
    if (favOnly) list = list.filter((node) => node.kind === "file" && node.favorite);
    else if (q) list = list.filter((node) => node.name.toLowerCase().includes(q));
    else list = list.filter((node) => node.parentId === activeParent);
    const parentName = (node: NodeRecord) => {
      const names: string[] = [];
      let parent = node.parentId;
      const map = new Map(scopeNodes.map((item) => [item.id, item]));
      while (parent) {
        const folder = map.get(parent);
        if (!folder) break;
        names.push(folder.name);
        parent = folder.parentId;
      }
      return names.reverse().join(" / ");
    };
    return [...list]
      .sort((a, b) => {
        if (!q && !favOnly && a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
        if (sort === "date") return b.updatedAt - a.updatedAt;
        if (sort === "ext") return a.ext.localeCompare(b.ext) || a.name.localeCompare(b.name, "pt", { numeric: true });
        return a.name.localeCompare(b.name, "pt", { numeric: true, sensitivity: "base" });
      })
      .map((node) => ({ node, path: q || favOnly ? parentName(node) : "" }));
  }, [scopeNodes, query, favOnly, activeParent, sort]);

  const title = mode === "backup" ? backups.find((item) => item.id === backupId)?.name || "Backup" : library ? LIBRARY_META[library].title : "Arquivos";
  const hint = mode === "library" && library ? LIBRARY_META[library].hint : "A estrutura original de pastas deste backup está preservada neste aparelho.";

  const onPick = (list: FileList | null) => {
    if (!list?.length) return;
    void importFiles(Array.from(list));
  };

  return (
    <div className="dock-pad flex min-h-dvh flex-col md:pb-8">
      <header className="sticky top-0 z-10 bg-bg/95 px-4 py-3 backdrop-blur md:px-8">
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Voltar"
            className="grid size-11 place-items-center rounded-2xl bg-surface"
            onClick={() => {
              if (activeParent) {
                if (mode === "backup") backupGoUp();
                else goUp();
                return;
              }
              if (mode === "backup") closeBackup();
              else closeLibrary();
            }}
          >
            <ArrowLeft className="size-5" />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-semibold">{title}</h1>
            <p className="truncate text-xs text-muted">{crumbs.length ? crumbs.map((crumb) => crumb.name).join(" / ") : "Raiz"}</p>
          </div>
          <button type="button" aria-label="Nova pasta" className="grid size-11 place-items-center rounded-2xl bg-surface" onClick={() => setSheet({ type: "new-folder" })}>
            <FolderPlus className="size-5" />
          </button>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-2xl bg-surface px-3">
            <Search className="size-4 text-muted" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar nesta biblioteca" className="w-full bg-transparent text-sm outline-none placeholder:text-muted" />
          </label>
          <button type="button" aria-label="Somente favoritos" onClick={toggleFavOnly} className={cn("grid size-11 place-items-center rounded-2xl", favOnly ? "bg-wav/20 text-wav" : "bg-surface text-muted")}>
            <Star className={cn("size-5", favOnly && "fill-wav")} />
          </button>
        </div>
        <div className="mt-2 flex gap-2 text-xs">
          {(["name", "ext", "date"] as const).map((id) => (
            <button key={id} type="button" onClick={() => setSort(id)} className={cn("h-8 rounded-full px-3", sort === id ? "bg-blue text-white" : "bg-surface text-muted")}>
              {id === "name" ? "Nome" : id === "ext" ? "Formato" : "Data"}
            </button>
          ))}
        </div>
      </header>

      <div className="px-4 md:px-8">
        {!visible.length && (
          <div className="mt-8 rounded-card bg-surface p-5 ring-1 ring-line">
            <h2 className="text-lg font-semibold">{query || favOnly ? "Nada encontrado" : "Biblioteca vazia"}</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">{query || favOnly ? "Tente outro nome ou limpe o filtro." : hint}</p>
            {!query && !favOnly && (
              <button type="button" className="mt-4 h-12 rounded-2xl bg-blue px-4 font-semibold text-white" onClick={() => fileRef.current?.click()}>
                Importar arquivos
              </button>
            )}
          </div>
        )}
        <div className="mt-2 flex flex-col">
          {visible.map(({ node, path }) => (
            <Row key={node.id} node={node} path={path} />
          ))}
        </div>
      </div>

      {selecting && selected.length > 0 && (
        <div className="fixed inset-x-0 bottom-16 z-20 mx-auto flex max-w-lg gap-2 px-4 md:bottom-6">
          <button type="button" className="h-12 flex-1 rounded-2xl bg-blue font-semibold text-white" onClick={() => void sendSelection(selected)}>
            Enviar
          </button>
          <button type="button" className="h-12 rounded-2xl bg-surface px-4 font-semibold" onClick={() => setSheet({ type: "context", ids: selected })}>
            Ações
          </button>
          <button type="button" className="h-12 rounded-2xl bg-surface px-4 text-muted" onClick={clearSelection}>
            Limpar
          </button>
        </div>
      )}

      {!selecting && (
        <div className="fixed inset-x-0 bottom-16 z-20 mx-auto flex max-w-lg gap-2 px-4 md:bottom-6">
          <button type="button" className="flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-blue font-semibold text-white" onClick={() => fileRef.current?.click()}>
            <Upload className="size-4" />
            Importar
          </button>
          <button type="button" className="h-12 rounded-2xl bg-surface px-4 text-sm font-semibold" onClick={() => dirRef.current?.click()}>
            Pasta
          </button>
        </div>
      )}

      <input ref={fileRef} type="file" multiple className="sr-only" onChange={(event) => { onPick(event.target.files); event.target.value = ""; }} />
      <input
        ref={(element) => {
          dirRef.current = element;
          element?.setAttribute("webkitdirectory", "");
          element?.setAttribute("directory", "");
        }}
        type="file"
        multiple
        className="sr-only"
        onChange={(event) => { onPick(event.target.files); event.target.value = ""; }}
      />
    </div>
  );
}

export function FilesView() {
  const library = useXps((state) => state.library);
  const nodes = useXps((state) => state.nodes);
  const openLibrary = useXps((state) => state.openLibrary);
  const openPhoneScan = useXps((state) => state.openPhoneScan);
  const setSheet = useXps((state) => state.setSheet);
  const ids: LibraryId[] = ["svz", "sf2", "svd", "wav", "custom"];

  if (library) return <FileBrowser mode="library" />;

  return (
    <div className="dock-pad px-4 pt-5 md:px-8 md:pt-8">
      <h1 className="font-display text-3xl tracking-wide">Arquivos</h1>
      <p className="mt-1 text-sm text-muted">Bibliotecas separadas por formato. Segure um arquivo para enviar, copiar ou excluir.</p>
      <button type="button" onClick={() => void openPhoneScan()} className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-surface font-semibold ring-1 ring-line">
        <Smartphone className="size-4" />
        Buscar no celular
      </button>
      <div className="mt-5 flex flex-col gap-3">
        {ids.map((id) => {
          const meta = LIBRARY_META[id];
          const tone = libraryTone(id);
          const Icon = tone.Icon;
          const count = nodes.filter((node) => node.scope === "library" && node.library === id && node.kind === "file").length;
          const bytes = nodes.filter((node) => node.scope === "library" && node.library === id && node.kind === "file").reduce((sum, node) => sum + node.size, 0);
          return (
            <button key={id} type="button" onClick={() => openLibrary(id)} className="flex items-center gap-3 rounded-card bg-surface p-4 text-left ring-1 ring-line">
              <span className={`grid size-12 place-items-center rounded-2xl ${tone.wrap}`}>
                <Icon className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{meta.title}</span>
                <span className="block text-sm text-muted">{count ? `${count} · ${formatBytes(bytes)}` : "Vazia"}</span>
              </span>
            </button>
          );
        })}
      </div>
      <button type="button" className="mt-4 h-12 w-full rounded-2xl bg-blue font-semibold text-white" onClick={() => setSheet({ type: "new-backup", source: { type: "all" } })}>
        Criar backup com o que está aqui
      </button>
    </div>
  );
}
