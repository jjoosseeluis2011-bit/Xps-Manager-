import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, FolderSearch, Search, Smartphone } from "lucide-react";
import { cn } from "@/lib/cn";
import { formatBytes } from "@/lib/xps/format";
import { isEntering, phoneItems, type PhoneScanItem } from "@/lib/xps/phone-scan";
import { useXps } from "@/lib/xps/store";
import type { LibraryId } from "@/lib/xps/types";
import { ExtIcon } from "./ui";

type FilterId = "all" | "in" | "dup" | LibraryId;

const FILTERS: { id: FilterId; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "in", label: "Entram" },
  { id: "dup", label: "Repetidos" },
  { id: "svz", label: "SVZ" },
  { id: "sf2", label: "SF2" },
  { id: "svd", label: "SVD" },
  { id: "wav", label: "WAV" },
  { id: "custom", label: "Outros" },
];

const ROW = 76;

function bucketLine(item: PhoneScanItem, includeOthers: boolean): string {
  if (item.status === "duplicate") return "Repetido · mesmo nome e tamanho · fica de fora";
  if (item.status === "stored") return "Já está na biblioteca · fica de fora";
  if (item.bucket === "custom" && !includeOthers) return `Fica de fora · ${item.ext ? item.ext.toUpperCase() : "sem extensão"}`;
  if (item.bucket === "svz") return "Entra em SVZ · timbres";
  if (item.bucket === "sf2") return "Entra em SF2 · SoundFont";
  if (item.bucket === "svd") return "Entra em SVD · cenas";
  if (item.bucket === "wav") return "Entra em WAV · samples";
  return `Entra em Outros · ${item.ext ? item.ext.toUpperCase() : "sem extensão"}`;
}

function matches(item: PhoneScanItem, filter: FilterId, query: string, includeOthers: boolean) {
  if (query && !`${item.name} ${item.relativePath}`.toLowerCase().includes(query)) return false;
  if (filter === "in") return isEntering(item, includeOthers);
  if (filter === "dup") return item.status !== "keep";
  if (filter === "all") return true;
  return item.bucket === filter;
}

export function PhoneScan() {
  const open = useXps((state) => state.phoneOpen);
  const phase = useXps((state) => state.phonePhase);
  const found = useXps((state) => state.phoneFound);
  const rootLabel = useXps((state) => state.phoneRootLabel);
  const canResume = useXps((state) => state.phoneCanResume);
  const error = useXps((state) => state.phoneError);
  const progress = useXps((state) => state.phoneProgress);
  const result = useXps((state) => state.phoneResult);
  const version = useXps((state) => state.phoneVersion);
  const sources = useXps((state) => state.phoneSources);
  const skipped = useXps((state) => state.phoneSkipped);
  const closePhoneScan = useXps((state) => state.closePhoneScan);
  const scanPhoneDirectory = useXps((state) => state.scanPhoneDirectory);
  const scanPhoneFiles = useXps((state) => state.scanPhoneFiles);
  const scanSavedPhone = useXps((state) => state.scanSavedPhone);
  const confirmPhoneScan = useXps((state) => state.confirmPhoneScan);
  const cancelPhoneWork = useXps((state) => state.cancelPhoneWork);
  const setTab = useXps((state) => state.setTab);
  const dirRef = useRef<HTMLInputElement>(null);
  const modeRef = useRef<"replace" | "add">("replace");
  const scroller = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState<FilterId>("all");
  const [query, setQuery] = useState("");
  const [includeOthers, setIncludeOthers] = useState(true);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(480);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setViewport(element.clientHeight || 480));
    observer.observe(element);
    return () => observer.disconnect();
  }, [phase, version]);

  const summary = useMemo(() => {
    const rows = phoneItems();
    let enter = 0;
    let enterBytes = 0;
    let duplicates = 0;
    let stored = 0;
    const buckets = { svz: 0, sf2: 0, svd: 0, wav: 0, custom: 0 };
    for (const item of rows) {
      if (item.status === "duplicate") duplicates += 1;
      else if (item.status === "stored") stored += 1;
      if (!isEntering(item, includeOthers)) continue;
      enter += 1;
      enterBytes += item.size;
      buckets[item.bucket] += 1;
    }
    return { total: rows.length, enter, enterBytes, duplicates, stored, buckets };
  }, [version, includeOthers]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return phoneItems().filter((item) => matches(item, filter, q, includeOthers));
  }, [version, filter, query, includeOthers]);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    element.scrollTop = 0;
    setScrollTop(0);
  }, [filter, query, version]);

  if (!open) return null;

  const pickWithInput = (mode: "replace" | "add") => {
    modeRef.current = mode;
    dirRef.current?.click();
  };

  const pickDirectory = async (mode: "replace" | "add") => {
    modeRef.current = mode;
    const picker = window.showDirectoryPicker;
    if (!picker) {
      pickWithInput(mode);
      return;
    }
    try {
      let handle: FileSystemDirectoryHandle;
      const id = mode === "add" ? "xps-phone-extra" : "xps-phone-root";
      try {
        handle = await picker({ mode: "read", id });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (!(error instanceof TypeError)) throw error;
        handle = await picker({ mode: "readwrite", id });
      }
      await scanPhoneDirectory(handle, mode);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      pickWithInput(mode);
    }
  };

  const start = Math.max(0, Math.floor(scrollTop / ROW) - 3);
  const count = Math.ceil(viewport / ROW) + 6;
  const slice = visible.slice(start, start + count);
  const pct = progress?.total ? Math.min(100, Math.round((progress.index / progress.total) * 100)) : 0;

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-bg text-fg">
      <header className="flex items-center gap-2 px-4 py-3">
        <button
          type="button"
          aria-label="Fechar"
          className="grid size-11 place-items-center rounded-2xl bg-surface"
          onClick={() => {
            if (phase === "importing") cancelPhoneWork();
            else closePhoneScan();
          }}
        >
          <ArrowLeft className="size-5" />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold">Arquivos do celular</h1>
          <p className="truncate text-xs text-muted">
            {phase === "scanning"
              ? "Lendo a pasta…"
              : phase === "review"
                ? `${summary.total} encontrados${sources > 1 ? ` · ${sources} pastas` : rootLabel ? ` · ${rootLabel}` : ""}`
                : "Lista, tira repetido e separa"}
          </p>
        </div>
      </header>

      {phase === "idle" && (
        <div className="flex flex-1 flex-col gap-4 px-4 pb-8">
          <div className="rounded-card bg-surface p-5 ring-1 ring-line">
            <span className="grid size-12 place-items-center rounded-2xl bg-blue/15 text-blue">
              <Smartphone className="size-6" />
            </span>
            <h2 className="mt-4 text-xl font-semibold">Ver tudo de uma pasta</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              O celular pede a pasta uma vez. Escolha o armazenamento interno, a pasta de cima, para a lista trazer o que estiver dentro — inclusive milhares de arquivos.
              Se o nome e o tamanho forem iguais, fica só um. No confirmar, SVZ, SF2, SVD e WAV vão cada um para a sua biblioteca.
            </p>
          </div>
          {error && <p className="rounded-2xl bg-red/15 px-4 py-3 text-sm text-red">{error}</p>}
          {canResume && rootLabel && (
            <button type="button" className="h-12 rounded-2xl bg-blue font-semibold text-white" onClick={() => void scanSavedPhone()}>
              Ler de novo · {rootLabel}
            </button>
          )}
          <button
            type="button"
            className={cn("flex h-12 items-center justify-center gap-2 rounded-2xl font-semibold", canResume && rootLabel ? "bg-surface ring-1 ring-line" : "bg-blue text-white")}
            onClick={() => void pickDirectory("replace")}
          >
            <FolderSearch className="size-4" />
            Escolher a pasta do celular
          </button>
          <button type="button" className="h-12 rounded-2xl bg-surface font-semibold ring-1 ring-line" onClick={() => pickWithInput("replace")}>
            Abrir pela lista de arquivos
          </button>
        </div>
      )}

      {phase === "scanning" && (
        <div className="flex flex-1 flex-col items-start px-4">
          <p className="font-display text-5xl tracking-wide">{found}</p>
          <p className="mt-2 text-sm text-muted">arquivos encontrados até agora</p>
          <button type="button" className="mt-6 h-12 rounded-2xl bg-surface px-4 font-semibold" onClick={cancelPhoneWork}>
            Cancelar
          </button>
        </div>
      )}

      {phase === "review" && (
        <>
          <div className="px-4">
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div className="rounded-2xl bg-surface px-3 py-2">
                <span className="block text-xs text-muted">Entram</span>
                <span className="font-semibold">{summary.enter} · {formatBytes(summary.enterBytes)}</span>
              </div>
              <div className="rounded-2xl bg-surface px-3 py-2">
                <span className="block text-xs text-muted">Repetidos de fora</span>
                <span className="font-semibold">{summary.duplicates}</span>
              </div>
              <div className="rounded-2xl bg-surface px-3 py-2">
                <span className="block text-xs text-muted">Já salvos</span>
                <span className="font-semibold">{summary.stored}</span>
              </div>
              <div className="rounded-2xl bg-surface px-3 py-2">
                <span className="block text-xs text-muted">Separação</span>
                <span className="block truncate font-semibold">SVZ {summary.buckets.svz} · SF2 {summary.buckets.sf2} · SVD {summary.buckets.svd} · WAV {summary.buckets.wav}</span>
              </div>
            </div>
            {skipped > 0 && <p className="mt-2 text-xs text-muted">Algumas pastas do sistema não abriram. O que abriu está na lista.</p>}
            {error && <p className="mt-2 text-sm text-red">{error}</p>}
            <label className="mt-3 flex h-11 items-center gap-2 rounded-2xl bg-surface px-3">
              <Search className="size-4 text-muted" />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar na lista" className="w-full bg-transparent text-sm outline-none placeholder:text-muted" />
            </label>
            <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
              {FILTERS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFilter(item.id)}
                  className={cn("h-8 shrink-0 rounded-full px-3 text-xs", filter === item.id ? "bg-blue text-white" : "bg-surface text-muted")}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <div
            ref={scroller}
            className="min-h-0 flex-1 overflow-y-auto px-4"
            onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
          >
            {!visible.length && <p className="py-8 text-sm text-muted">{summary.total ? "Nada com esse filtro." : "Essa pasta não tem arquivos. Escolha outra."}</p>}
            <div className="relative" style={{ height: visible.length * ROW }}>
              {slice.map((item, index) => {
                const enters = isEntering(item, includeOthers);
                return (
                  <div key={item.id} className="absolute inset-x-0 flex items-center gap-3" style={{ top: (start + index) * ROW, height: ROW }}>
                    <ExtIcon ext={item.ext} kind="file" />
                    <span className={cn("min-w-0 flex-1", !enters && "opacity-60")}>
                      <span className="block truncate font-medium">{item.name}</span>
                      <span className="block truncate text-xs text-muted">
                        {formatBytes(item.size)}
                        {item.relativePath && item.relativePath !== item.name ? ` · ${item.relativePath}` : ""} · {bucketLine(item, includeOthers)}
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="border-t border-line bg-bg px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <button type="button" className="flex w-full items-center gap-3 py-1 text-left" onClick={() => setIncludeOthers((value) => !value)}>
              <span className={cn("grid size-6 shrink-0 place-items-center rounded-md", includeOthers ? "bg-blue text-white" : "bg-surface-3 text-transparent")}>
                <Check className="size-4" />
              </span>
              <span className="text-sm">Outros formatos também entram, cada extensão na sua pasta</span>
            </button>
            <div className="mt-2 flex gap-2">
              <button type="button" className="h-12 rounded-2xl bg-surface px-4 text-sm font-semibold" onClick={() => void pickDirectory("add")}>
                Mais pastas
              </button>
              <button
                type="button"
                disabled={!summary.enter}
                className="h-12 flex-1 rounded-2xl bg-blue font-semibold text-white disabled:opacity-40"
                onClick={() => void confirmPhoneScan(includeOthers)}
              >
                Confirmar e separar
              </button>
            </div>
          </div>
        </>
      )}

      {phase === "importing" && (
        <div className="px-4">
          <p className="text-sm text-muted">Separando {progress?.index ?? 0} de {progress?.total ?? 0}</p>
          <p className="mt-1 truncate font-medium">{progress?.name}</p>
          <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-surface-2">
            <div className="h-full bg-blue" style={{ width: `${pct}%` }} />
          </div>
          <button type="button" className="mt-6 h-12 rounded-2xl bg-surface px-4 font-semibold" onClick={cancelPhoneWork}>
            Parar · o que já entrou fica salvo
          </button>
        </div>
      )}

      {phase === "done" && result && (
        <div className="flex flex-1 flex-col gap-4 px-4">
          <div className="rounded-card bg-surface p-5 ring-1 ring-line">
            <h2 className="text-2xl font-semibold">{result.imported} separados</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">{result.note}</p>
            <p className="mt-3 text-sm">
              SVZ {result.svz} · SF2 {result.sf2} · SVD {result.svd} · WAV {result.wav} · Outros {result.custom}
            </p>
            {result.failed > 0 && <p className="mt-2 text-sm text-red">{result.failed} não entraram.</p>}
          </div>
          <button
            type="button"
            className="h-12 rounded-2xl bg-blue font-semibold text-white"
            onClick={() => {
              closePhoneScan();
              setTab("files");
            }}
          >
            Ver bibliotecas
          </button>
        </div>
      )}

      <input
        ref={(element) => {
          dirRef.current = element;
          element?.setAttribute("webkitdirectory", "");
          element?.setAttribute("directory", "");
        }}
        type="file"
        multiple
        className="sr-only"
        onChange={(event) => {
          const list = event.target.files;
          if (!list?.length) return;
          const files = Array.from(list);
          event.target.value = "";
          void scanPhoneFiles(files, modeRef.current);
        }}
      />
    </div>
  );
}
