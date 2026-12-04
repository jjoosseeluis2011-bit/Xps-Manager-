import { useEffect, useSyncExternalStore } from "react";
import { Database, FolderOpen, Home, Music, Wrench } from "lucide-react";
import { cn } from "@/lib/cn";
import { formatClock } from "@/lib/xps/midi/engine";
import { getMidiSnapshot, subscribeMidi } from "@/lib/xps/midi/session";
import type { TabId } from "@/lib/xps/types";
import { useXps } from "@/lib/xps/store";
import { BackupsView } from "./BackupsView";
import { FilesView } from "./FilesView";
import { HomeView } from "./HomeView";
import { MidiStudio } from "./MidiStudio";
import { Overlays } from "./Overlays";
import { PhoneScan } from "./PhoneScan";
import { ToolsView } from "./ToolsView";
import { Wordmark } from "./ui";

const TABS: { id: TabId; label: string; icon: typeof Home }[] = [
  { id: "home", label: "Início", icon: Home },
  { id: "files", label: "Arquivos", icon: FolderOpen },
  { id: "midi", label: "MIDI", icon: Music },
  { id: "backups", label: "Backups", icon: Database },
  { id: "tools", label: "Ferramentas", icon: Wrench },
];

export function App() {
  const bootError = useXps((state) => state.bootError);
  const init = useXps((state) => state.init);
  const tab = useXps((state) => state.tab);
  const setTab = useXps((state) => state.setTab);
  const midi = useSyncExternalStore(subscribeMidi, getMidiSnapshot);

  useEffect(() => {
    void init();
  }, [init]);

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <div className="mx-auto flex min-h-dvh max-w-6xl">
        <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-r border-line bg-surface px-3 py-5 md:flex">
          <div className="px-2">
            <Wordmark />
            <p className="mt-2 text-xs text-muted">Roland XPS-10X · offline</p>
          </div>
          <nav className="mt-8 flex flex-col gap-1">
            {TABS.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={cn(
                    "flex h-12 items-center gap-3 rounded-2xl px-3 text-left text-sm font-medium",
                    active ? "bg-red/15 text-fg" : "text-muted hover:bg-surface-2 hover:text-fg",
                  )}
                >
                  <Icon className={cn("size-5", active && "text-red")} />
                  {item.label}
                </button>
              );
            })}
          </nav>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          {bootError && (
            <p className="bg-red px-4 py-3 text-sm text-white">
              {bootError}
              <button type="button" className="ml-3 underline" onClick={() => void init()}>
                Tentar de novo
              </button>
            </p>
          )}
          {tab === "home" && <HomeView />}
          {tab === "files" && <FilesView />}
          {tab === "midi" && <MidiStudio />}
          {tab === "backups" && <BackupsView />}
          {tab === "tools" && <ToolsView />}
        </div>
      </div>
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur md:hidden">
        <div className="mx-auto grid max-w-lg grid-cols-5 pb-[env(safe-area-inset-bottom)]">
          {TABS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={cn("flex h-16 flex-col items-center justify-center gap-1 text-[10px] leading-none", active ? "text-red" : "text-muted")}
              >
                <Icon className="size-5" />
                {item.label}
              </button>
            );
          })}
        </div>
      </nav>
      <Overlays />
      <PhoneScan />
      {midi.phase !== "idle" && tab !== "midi" && (
        <button
          type="button"
          onClick={() => setTab("midi")}
          className="fixed bottom-20 left-1/2 z-40 -translate-x-1/2 rounded-full bg-red px-4 py-2 text-sm font-semibold text-white shadow-lg"
        >
          Gravando MIDI {formatClock(midi.elapsedMs)}
        </button>
      )}
    </div>
  );
}
