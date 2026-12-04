import { ArrowLeft, Folder, Usb } from "lucide-react";
import { formatBytes } from "@/lib/xps/format";
import { extOf } from "@/lib/xps/roland";
import { useXps } from "@/lib/xps/store";
import { ExtIcon } from "./ui";

export function UsbPanel({ compact = false }: { compact?: boolean }) {
  const usb = useXps((state) => state.usb);
  const usbOpen = useXps((state) => state.usbOpen);
  const usbPath = useXps((state) => state.usbPath);
  const entries = useXps((state) => state.usbEntries);
  const busy = useXps((state) => state.usbBusy);
  const connectVolume = useXps((state) => state.connectVolume);
  const disconnectVolume = useXps((state) => state.disconnectVolume);
  const openUsb = useXps((state) => state.openUsb);
  const closeUsb = useXps((state) => state.closeUsb);
  const enterUsb = useXps((state) => state.enterUsb);
  const usbUp = useXps((state) => state.usbUp);
  const refreshUsb = useXps((state) => state.refreshUsb);
  const importFromUsb = useXps((state) => state.importFromUsb);
  const setSheet = useXps((state) => state.setSheet);

  if (compact && usbOpen) return null;

  if (!compact && !usbOpen) return null;

  if (compact) {
    return (
      <section className="mt-4 rounded-card bg-surface p-4 ring-1 ring-line">
        <div className="flex items-center gap-3">
          <span className={`grid size-11 place-items-center rounded-2xl ${usb.phase === "connected" ? "bg-ok/20 text-ok" : "bg-surface-2 text-muted"}`}>
            <Usb className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">{usb.phase === "connected" ? usb.label : "Nenhum pendrive com acesso"}</h2>
            <p className="text-sm text-muted">
              {usb.phase === "connected"
                ? usb.free != null
                  ? `Livre ${formatBytes(usb.free)}${usb.total != null ? ` de ${formatBytes(usb.total)}` : ""}`
                  : "Pasta liberada. O navegador não informa a capacidade do volume."
                : "Conecte a raiz do pendrive ou, se o acesso direto não abrir, envie um pacote com as pastas oficiais."}
            </p>
          </div>
        </div>
        <div className="mt-3 flex gap-2">
          <button type="button" className="h-11 flex-1 rounded-2xl bg-blue text-sm font-semibold text-white" onClick={() => void connectVolume()}>
            {usb.phase === "connected" ? "Trocar pasta" : "Conectar pendrive"}
          </button>
          {usb.phase === "connected" && (
            <button type="button" className="h-11 rounded-2xl bg-surface-2 px-4 text-sm font-semibold" onClick={() => void openUsb()}>
              Abrir
            </button>
          )}
          {usb.phase !== "off" && (
            <button type="button" className="h-11 rounded-2xl bg-surface-2 px-4 text-sm text-muted" onClick={() => void disconnectVolume()}>
              Soltar
            </button>
          )}
        </div>
      </section>
    );
  }

  return (
    <div className="dock-pad px-4 pt-5 md:px-8 md:pb-8">
      <div className="flex items-center gap-2">
        <button type="button" aria-label="Voltar" className="grid size-11 place-items-center rounded-2xl bg-surface" onClick={closeUsb}>
          <ArrowLeft className="size-5" />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold">{usb.label || "Pendrive"}</h1>
          <p className="truncate text-xs text-muted">{usbPath || "Raiz do volume"}</p>
        </div>
        <button type="button" className="h-11 rounded-2xl bg-surface px-3 text-sm" onClick={() => void refreshUsb()}>
          Atualizar
        </button>
      </div>

      {usb.phase !== "connected" ? (
        <div className="mt-6 rounded-card bg-surface p-5 ring-1 ring-line">
          <h2 className="text-lg font-semibold">Pendrive sem acesso</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Escolha a raiz do pendrive formatado no XPS-10X. No Galaxy, o sistema pede permissão do volume. Se este navegador bloquear a pasta, o envio ainda gera o pacote com IMPORT, ROLAND/SOUND e SONG LIST.
          </p>
          <button type="button" className="mt-4 h-12 rounded-2xl bg-blue px-4 font-semibold text-white" onClick={() => void connectVolume()}>
            Conectar pendrive
          </button>
        </div>
      ) : (
        <div className="mt-4">
          {usbPath && (
            <button type="button" className="mb-2 flex h-12 items-center gap-3 text-sm text-blue" onClick={() => void usbUp()}>
              <Folder className="size-4" />
              Pasta anterior
            </button>
          )}
          {busy && <p className="text-sm text-muted">Lendo o volume…</p>}
          {!busy && !entries.length && <p className="rounded-card bg-surface p-4 text-sm text-muted">Esta pasta está vazia.</p>}
          <div className="flex flex-col">
            {entries.map((entry) => {
              const path = usbPath ? `${usbPath}/${entry.name}` : entry.name;
              return (
                <div key={path} className="flex items-center gap-2 py-1">
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl px-2 py-2 text-left active:bg-surface-2"
                    onClick={() => {
                      if (entry.kind === "directory") void enterUsb(entry.name);
                    }}
                  >
                    <ExtIcon ext={extOf(entry.name)} kind={entry.kind === "directory" ? "folder" : "file"} />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{entry.name}</span>
                      <span className="block text-xs text-muted">{entry.kind === "directory" ? "Pasta" : formatBytes(entry.size || 0)}</span>
                    </span>
                  </button>
                  {entry.kind === "file" && (
                    <>
                      <button type="button" className="h-10 rounded-xl bg-surface px-3 text-xs font-semibold" onClick={() => void importFromUsb(path)}>
                        Trazer
                      </button>
                      <button type="button" className="h-10 rounded-xl px-3 text-xs text-red" onClick={() => setSheet({ type: "usb-delete", path, name: entry.name })}>
                        Apagar
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
