import { useEffect, useRef, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { AudioLines, AudioWaveform, Clapperboard, File, Folder, Music2, Usb } from "lucide-react";
import { cn } from "@/lib/cn";
import type { LibraryId } from "@/lib/xps/types";

export function Wordmark() {
  return (
    <div className="relative inline-flex items-end gap-2">
      <span className="font-display text-3xl leading-none tracking-wide text-fg">XPS</span>
      <span className="font-display text-3xl leading-none tracking-wide text-red">Manager</span>
      <span className="absolute -bottom-1 left-12 h-0.5 w-14 rounded-full bg-red" />
    </div>
  );
}

export function ExtIcon({ ext, kind }: { ext: string; kind: "file" | "folder" }) {
  if (kind === "folder") {
    return (
      <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-blue/15 text-blue">
        <Folder className="size-5" />
      </span>
    );
  }
  const tone =
    ext === "svz"
      ? "bg-svz/15 text-svz"
      : ext === "sf2"
        ? "bg-sf2/15 text-sf2"
        : ext === "svd"
          ? "bg-svd/15 text-svd"
          : ext === "wav" || ext === "aiff" || ext === "aif"
            ? "bg-wav/15 text-wav"
            : "bg-surface-3 text-muted";
  const Icon = ext === "svz" ? Music2 : ext === "sf2" ? AudioLines : ext === "svd" ? Clapperboard : ext === "wav" ? AudioWaveform : ext === "exz" ? Usb : File;
  return (
    <span className={cn("grid size-11 shrink-0 place-items-center rounded-2xl", tone)}>
      <Icon className="size-5" />
    </span>
  );
}

export function libraryTone(id: LibraryId) {
  if (id === "svz") return { wrap: "bg-svz/15 text-svz", Icon: Music2 };
  if (id === "sf2") return { wrap: "bg-sf2/15 text-sf2", Icon: AudioLines };
  if (id === "svd") return { wrap: "bg-svd/15 text-svd", Icon: Clapperboard };
  if (id === "wav") return { wrap: "bg-wav/15 text-wav", Icon: AudioWaveform };
  return { wrap: "bg-sf2/15 text-sf2", Icon: Folder };
}

export function useLongPress(onLong: () => void) {
  const timer = useRef<number | null>(null);
  const fired = useRef(false);
  const x = useRef(0);
  const y = useRef(0);
  const clear = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clear, []);
  return {
    consumed() {
      const was = fired.current;
      fired.current = false;
      return was;
    },
    bind: {
      onPointerDown: (event: PointerEvent) => {
        if (event.button !== 0) return;
        fired.current = false;
        x.current = event.clientX;
        y.current = event.clientY;
        clear();
        timer.current = window.setTimeout(() => {
          fired.current = true;
          onLong();
        }, 460);
      },
      onPointerMove: (event: PointerEvent) => {
        if (Math.hypot(event.clientX - x.current, event.clientY - y.current) > 12) clear();
      },
      onPointerUp: clear,
      onPointerCancel: clear,
      onContextMenu: (event: MouseEvent) => {
        event.preventDefault();
        fired.current = true;
        onLong();
      },
    },
  };
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 md:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="xps-rise max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-surface p-4 pb-8 shadow-2xl md:rounded-3xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line md:hidden" />
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button type="button" className="h-10 rounded-xl px-3 text-sm text-muted" onClick={onClose}>
            Fechar
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-muted">{label}</span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-12 w-full rounded-2xl border border-line bg-bg px-3 text-fg outline-none focus:border-blue"
      />
    </label>
  );
}
