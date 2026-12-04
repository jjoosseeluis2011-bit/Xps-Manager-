import { useEffect, useState } from "react";
import { DEFAULT_SETTINGS, isOfficialPath } from "@/lib/xps/roland";
import { formatBytes } from "@/lib/xps/format";
import { useXps } from "@/lib/xps/store";
import type { AppSettings, LibraryId } from "@/lib/xps/types";
import { UsbPanel } from "./UsbPanel";
import { Field } from "./ui";

const ROWS: { id: LibraryId | "backup"; label: string }[] = [
  { id: "svz", label: "SVZ · timbres" },
  { id: "sf2", label: "SF2 · SoundFonts" },
  { id: "svd", label: "SVD · cenas" },
  { id: "wav", label: "WAV · áudio" },
  { id: "custom", label: "Minhas pastas" },
  { id: "backup", label: "Backups" },
];

export function ToolsView() {
  const settings = useXps((state) => state.settings);
  const nodes = useXps((state) => state.nodes);
  const quota = useXps((state) => state.quota);
  const saveSettings = useXps((state) => state.saveSettings);
  const usbOpen = useXps((state) => state.usbOpen);
  const [draft, setDraft] = useState<AppSettings>(settings);

  useEffect(() => setDraft(settings), [settings]);

  if (usbOpen) return <UsbPanel />;

  const patchDest = (key: keyof AppSettings["destinations"], value: string) => {
    setDraft({ ...draft, destinations: { ...draft.destinations, [key]: value } });
  };

  return (
    <div className="dock-pad px-4 pt-5 md:px-8 md:pt-8 md:pb-10">
      <h1 className="font-display text-3xl tracking-wide">Ferramentas</h1>
      <p className="mt-1 text-sm text-muted">Pendrive, destinos oficiais do XPS-10X e espaço usado.</p>
      <UsbPanel compact />

      <section className="mt-5 rounded-card bg-surface p-4 ring-1 ring-line">
        <h2 className="font-semibold">Destinos no pendrive</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          Conforme o Reference Manual do XPS-10X: SVZ e SVD em ROLAND/SOUND, samples em IMPORT, áudio dos pads numa subpasta de SONG LIST. O app só cria a pasta que falta. Não formata e não apaga o pendrive.
        </p>
        <div className="mt-4 flex flex-col gap-3">
          <Field label="SVZ · timbres" value={draft.destinations.svz} onChange={(value) => patchDest("svz", value)} />
          <Field label="SVD · cenas" value={draft.destinations.svd} onChange={(value) => patchDest("svd", value)} />
          <Field label="WAV · sample import" value={draft.destinations.wavImport} onChange={(value) => patchDest("wavImport", value)} />
          <Field label="WAV/AIFF · audio player" value={draft.destinations.wavSongList} onChange={(value) => patchDest("wavSongList", value)} />
          <label className="block">
            <span className="mb-1 block text-xs text-muted">Subpasta de SONG LIST</span>
            <input
              value={draft.songListFolder}
              onChange={(event) => setDraft({ ...draft, songListFolder: event.target.value })}
              className="h-12 w-full rounded-2xl border border-line bg-bg px-3 outline-none focus:border-blue"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setDraft({ ...draft, wavMode: "import" })} className={`h-12 rounded-2xl text-sm font-semibold ${draft.wavMode === "import" ? "bg-blue text-white" : "bg-surface-2 text-muted"}`}>
              WAV para IMPORT
            </button>
            <button type="button" onClick={() => setDraft({ ...draft, wavMode: "songlist" })} className={`h-12 rounded-2xl text-sm font-semibold ${draft.wavMode === "songlist" ? "bg-blue text-white" : "bg-surface-2 text-muted"}`}>
              WAV para pads
            </button>
          </div>
          {!isOfficialPath(draft.destinations.svz) || !isOfficialPath(draft.destinations.svd) || !isOfficialPath(draft.destinations.wavImport) ? (
            <p className="text-sm text-wav">Há um destino fora da arquitetura do manual. O teclado pode não listar esses arquivos.</p>
          ) : null}
          <div className="flex gap-2">
            <button type="button" className="h-12 flex-1 rounded-2xl bg-blue font-semibold text-white" onClick={() => void saveSettings(draft)}>
              Salvar destinos
            </button>
            <button
              type="button"
              className="h-12 rounded-2xl bg-surface-2 px-4 text-sm font-semibold"
              onClick={() => setDraft({ ...draft, destinations: DEFAULT_SETTINGS.destinations, wavMode: "import", songListFolder: "SONG1" })}
            >
              Padrão Roland
            </button>
          </div>
        </div>
      </section>

      <section className="mt-4 rounded-card bg-surface p-4 ring-1 ring-line">
        <h2 className="font-semibold">Espaço</h2>
        <div className="mt-3 flex flex-col">
          {ROWS.map((row) => {
            const files = nodes.filter((node) => {
              if (node.kind !== "file") return false;
              if (row.id === "backup") return node.scope === "backup";
              return node.scope === "library" && node.library === row.id;
            });
            const size = files.reduce((sum, node) => sum + node.size, 0);
            return (
              <div key={row.id} className="flex items-center justify-between border-b border-line py-3 last:border-0">
                <span>{row.label}</span>
                <span className="text-sm text-muted">
                  {files.length} · {formatBytes(size)}
                </span>
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-muted">
          {quota?.quota
            ? `Cota local ${formatBytes(quota.usage)} usados de ${formatBytes(quota.quota)}. Sem limite artificial de quantidade.`
            : "Sem limite artificial de quantidade. O teto é o espaço livre do aparelho."}
        </p>
      </section>

      <section className="mt-4 rounded-card bg-surface p-4 ring-1 ring-line">
        <h2 className="font-semibold">Mapa real do pendrive</h2>
        <pre className="mt-3 whitespace-pre-wrap font-sans text-sm leading-relaxed text-muted">{`raiz
├─ IMPORT/                 samples WAV
├─ ROLAND/SOUND/           .SVZ e .SVD
├─ ROLAND/XPS-10X/BACKUP/  backup feito no teclado
└─ SONG LIST/SONG1/        WAV e AIFF dos pads
raiz/*.EXZ                 expansão, ligar com ENTER`}</pre>
        <ul className="mt-3 list-disc space-y-1 pl-4 text-sm text-muted">
          <li>Formate o pendrive no próprio XPS-10X antes do primeiro uso. Este app nunca formata.</li>
          <li>Sample: WAV PCM, 44,1 ou 48 kHz, 16 ou 24 bits, nome com até 24 caracteres.</li>
          <li>SF2 não é formato do teclado e não é enviado.</li>
          <li>Nomes originais são preservados na biblioteca. No envio, você escolhe se o pendrive recebe o nome original ou um nome compatível.</li>
        </ul>
      </section>
    </div>
  );
}
