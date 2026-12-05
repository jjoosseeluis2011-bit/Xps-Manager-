import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Pause, Play, Square } from "lucide-react";
import { db } from "@/lib/xps/db";
import { formatDateTime } from "@/lib/xps/format";
import { formatClock, TakePlayer } from "@/lib/xps/midi/engine";
import { hitTest, paintKeyboard, type Hits } from "@/lib/xps/midi/keyboard";
import {
  connectMidi,
  getMidiSnapshot,
  loadSustain,
  moveWheel,
  panic,
  pauseRecording,
  playKey,
  releaseKey,
  resumeRecording,
  saveSustain,
  stage,
  startRecording,
  stopRecording,
  subscribeMidi,
} from "@/lib/xps/midi/session";
import { decodeSmf, encodeSmf, sliceEvents } from "@/lib/xps/midi/smf";
import type { SustainMode, TakeRecord } from "@/lib/xps/midi/types";
import { renderPerformanceMp4 } from "@/lib/xps/midi/video";
import { cn } from "@/lib/cn";

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.rel = "noopener";
  link.style.display = "none";
  // O link precisa estar no documento para o Chrome do Android iniciar o download.
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Arquivos grandes (MP4) levam mais tempo para ser gravados: não revogar cedo demais.
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
}

interface ReadyVideo {
  url: string;
  name: string;
  file: File;
}

export function MidiStudio() {
  const live = useSyncExternalStore(subscribeMidi, getMidiSnapshot);
  const [takes, setTakes] = useState<TakeRecord[]>([]);
  const [mode, setMode] = useState<SustainMode>(() => loadSustain());
  const [baseC, setBaseC] = useState(36);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [playMs, setPlayMs] = useState(0);
  const [rate, setRate] = useState(1);
  const [message, setMessage] = useState("");
  const [exporting, setExporting] = useState(0);
  const [readyVideo, setReadyVideo] = useState<ReadyVideo | null>(null);
  const [videoSize, setVideoSize] = useState<"720" | "1080">("720");
  const [videoFps, setVideoFps] = useState<30 | 60>(30);
  const [videoAspect, setVideoAspect] = useState<"16:9" | "9:16">("16:9");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hits = useRef<Hits>({ keys: [], wheels: [] });
  const playerRef = useRef<TakePlayer | null>(null);
  const pointers = useRef(new Map<number, { note?: number; wheel?: "pitch" | "mod" }>());
  const wheelAt = useRef(0);
  const rangePlay = useRef(false);
  const active = takes.find((take) => take.id === activeId) ?? null;

  useEffect(() => {
    return () => {
      if (readyVideo) URL.revokeObjectURL(readyVideo.url);
    };
  }, [readyVideo]);

  const shareVideo = async (video: ReadyVideo) => {
    try {
      await navigator.share({ files: [video.file], title: video.name });
    } catch {
      /* cancelado ou indisponível: o botão Baixar continua valendo */
    }
  };

  const reload = async () => {
    const rows = await db.allTakes();
    setTakes(rows.sort((a, b) => b.createdAt - a.createdAt));
  };

  useEffect(() => {
    void reload().catch((reason: unknown) => setMessage(reason instanceof Error ? reason.message : "Não foi possível abrir as gravações."));
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let frame = 0;
    let lastUi = 0;
    const draw = (now: number) => {
      const player = playerRef.current;
      let clock = formatClock(live.phase === "idle" ? 0 : live.elapsedMs);
      if (player && active && live.phase === "idle") {
        const into = stage;
        const time = player.tick(into);
        if (rangePlay.current && active.markOut != null && time >= active.markOut) {
          player.pause();
          rangePlay.current = false;
        }
        clock = formatClock(time);
        if (player.playing && now - lastUi > 200) {
          lastUi = now;
          setPlayMs(time);
          setPlaying(true);
        } else if (!player.playing && playing) {
          setPlaying(false);
          setPlayMs(time);
        }
      }
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const width = Math.max(320, Math.round(rect.width * dpr));
      const height = Math.max(180, Math.round(rect.height * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      hits.current = paintKeyboard(ctx, width, height, {
        stage: player && active ? stage : stage,
        baseC,
        recording: live.phase === "recording",
        clock: player && active ? clock : formatClock(live.elapsedMs),
        title: active?.name || "MIDI Studio",
        device: live.deviceName,
        minKeyHeight: Math.round(84 * dpr),
      });
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [active, baseC, live.deviceName, live.elapsedMs, live.phase, playing]);

  const ensurePlayer = (take: TakeRecord) => {
    const player = new TakePlayer(take.events, take.durationMs, mode);
    player.seek(0);
    player.setRate(rate);
    playerRef.current = player;
    setActiveId(take.id);
    setPlayMs(0);
    setPlaying(false);
    player.tick(stage);
  };

  const onMode = (next: SustainMode) => {
    setMode(next);
    saveSustain(next);
    playerRef.current?.setMode(next);
  };

  const stopAndSave = async () => {
    playerRef.current?.pause();
    setPlaying(false);
    const result = await stopRecording();
    if (!result) {
      setMessage("Nada foi gravado. Toque uma nota no teclado da tela ou conecte o USB.");
      return;
    }
    const take: TakeRecord = {
      id: crypto.randomUUID(),
      name: `Gravação ${new Date().toLocaleString("pt-BR", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}`,
      createdAt: Date.now(),
      durationMs: result.durationMs,
      noteCount: result.noteCount,
      deviceName: result.deviceName,
      markIn: null,
      markOut: null,
      events: result.events,
    };
    await db.putTake(take);
    await reload();
    ensurePlayer(take);
    setMessage("MIDI salvo neste aparelho. A execução original não foi alterada.");
  };

  const updateTake = async (next: TakeRecord) => {
    await db.putTake(next);
    setTakes((current) => current.map((take) => (take.id === next.id ? next : take)));
  };

  const exportMidi = (take: TakeRecord, range: boolean) => {
    const span = range && take.markIn != null && take.markOut != null && take.markOut > take.markIn
      ? sliceEvents(take.events, take.markIn, take.markOut)
      : { events: take.events, durationMs: take.durationMs };
    const bytes = encodeSmf(span.events, span.durationMs);
    downloadBlob(new Blob([new Uint8Array(bytes)], { type: "audio/midi" }), `${take.name}${range ? "-trecho" : ""}.mid`);
  };

  const exportVideo = async (take: TakeRecord) => {
    const ranged = take.markIn != null && take.markOut != null && take.markOut > take.markIn;
    const span = ranged ? sliceEvents(take.events, take.markIn ?? 0, take.markOut ?? take.durationMs) : { events: take.events, durationMs: take.durationMs };
    if (span.durationMs < 80) {
      setMessage("O trecho é curto demais para um vídeo.");
      return;
    }
    const height = videoSize === "1080" ? 1080 : 720;
    const width = videoAspect === "16:9" ? Math.round((height * 16) / 9) : Math.round((height * 9) / 16);
    const longSide = videoAspect === "16:9" ? width : height;
    const shortSide = videoAspect === "16:9" ? height : width;
    setReadyVideo(null);
    setExporting(0.01);
    try {
      const blob = await renderPerformanceMp4({
        events: span.events,
        durationMs: span.durationMs,
        mode,
        title: take.name,
        width: videoAspect === "16:9" ? longSide : shortSide,
        height: videoAspect === "16:9" ? shortSide : longSide,
        fps: videoFps,
        onProgress: setExporting,
      });
      const name = `${take.name}${ranged ? "-trecho" : ""}.mp4`;
      const file = new File([blob], name, { type: "video/mp4" });
      // A renderização demora e o "gesto" do toque já expirou: por isso não chamamos navigator.share aqui.
      // O vídeo fica pronto e o botão "Baixar MP4" (um toque novo) garante o download.
      setReadyVideo({ url: URL.createObjectURL(blob), name, file });
      setMessage("MP4 pronto! Toque em “Baixar MP4” logo abaixo. Ele não tem áudio: sincronize a imagem com a sua gravação no CapCut.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Não foi possível gerar o MP4.");
    } finally {
      setExporting(0);
    }
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (playerRef.current?.playing) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(event.pointerId);
    const rect = canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((event.clientY - rect.top) / rect.height) * canvas.height;
    const hit = hitTest(hits.current, x, y);
    if (!hit) return;
    if (hit.type === "key") {
      const velocity = Math.max(24, Math.min(127, Math.round(40 + ((y - (hits.current.keys.find((key) => key.note === hit.note)?.y ?? y)) / 80) * 40)));
      pointers.current.set(event.pointerId, { note: hit.note });
      playKey(hit.note, velocity);
    } else {
      pointers.current.set(event.pointerId, { wheel: hit.kind });
      sendWheel(hit.kind, hit.y, hit.top, hit.height);
    }
  };

  const sendWheel = (kind: "pitch" | "mod", y: number, top: number, height: number) => {
    const now = performance.now();
    if (now - wheelAt.current < 30 && kind === "mod") return;
    wheelAt.current = now;
    const amount = Math.max(0, Math.min(1, 1 - (y - top) / height));
    moveWheel(kind, amount);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const held = pointers.current.get(event.pointerId);
    if (!held?.wheel || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const y = ((event.clientY - rect.top) / rect.height) * canvas.height;
    const wheel = hits.current.wheels.find((item) => item.kind === held.wheel);
    if (!wheel) return;
    sendWheel(held.wheel, y, wheel.y, wheel.h);
  };

  const onPointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const held = pointers.current.get(event.pointerId);
    pointers.current.delete(event.pointerId);
    if (held?.note != null) releaseKey(held.note);
    if (held?.wheel === "pitch") moveWheel("pitch", 0.5);
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const decoded = decodeSmf(new Uint8Array(await file.arrayBuffer()));
      const take: TakeRecord = {
        id: crypto.randomUUID(),
        name: file.name.replace(/\.mid$/i, "") || "MIDI importado",
        createdAt: Date.now(),
        durationMs: Math.max(decoded.durationMs, 1),
        noteCount: decoded.events.filter((item) => item.kind === "noteon" && item.b > 0).length,
        deviceName: "Arquivo importado",
        markIn: null,
        markOut: null,
        events: decoded.events,
      };
      await db.putTake(take);
      await reload();
      ensurePlayer(take);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Não foi possível ler este MIDI.");
    }
  };

  return (
    <div className="dock-pad px-4 pt-5 md:px-8 md:pt-8">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl tracking-wide">MIDI Studio</h1>
          <p className="mt-1 text-sm text-muted">Grava o que você toca e mostra as teclas. O som fica para o CapCut.</p>
        </div>
      </div>

      <section className="mt-4 rounded-card bg-surface p-4 ring-1 ring-line">
        <div className="flex items-center gap-2">
          <span className={cn("size-2.5 rounded-full", live.connected ? "bg-ok" : "bg-muted")} />
          <p className="text-sm font-medium">{live.connected ? live.deviceName : "USB MIDI desconectado"}</p>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-muted">{live.error || live.statusLine}</p>
        <p className="mt-2 text-xs leading-relaxed text-muted">{live.exclusiveNote}</p>
        <button type="button" className="mt-3 h-11 rounded-2xl bg-surface-2 px-4 text-sm font-semibold" onClick={() => void connectMidi()}>
          Conectar teclado USB
        </button>
      </section>

      <canvas
        ref={canvasRef}
        className="mt-4 w-full touch-none rounded-card"
        style={{ aspectRatio: "4 / 1", minHeight: 150, maxHeight: 320 }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="h-11 rounded-2xl bg-surface-2 px-3 text-sm font-semibold" onClick={() => setBaseC((value) => Math.max(36, value - 12))}>
          −
        </button>
        <button type="button" className="h-11 rounded-2xl bg-surface-2 px-3 text-sm font-semibold" onClick={() => setBaseC((value) => Math.min(84, value + 12))}>
          +
        </button>
        <span className="rounded-2xl bg-surface px-3 py-2 text-xs font-semibold text-muted">C{baseC / 12 - 1}</span>
        <span className="ml-auto font-display text-2xl tabular-nums">{active && playerRef.current ? formatClock(playMs) : formatClock(live.elapsedMs)}</span>
      </div>

      <div className="mt-3 grid grid-cols-4 gap-2">
        <button
          type="button"
          className={cn("h-12 rounded-2xl text-sm font-semibold", live.phase === "recording" ? "bg-red text-white" : "bg-surface-2")}
          onClick={() => void startRecording()}
        >
          REC
        </button>
        <button
          type="button"
          className="h-12 rounded-2xl bg-surface-2 text-sm font-semibold"
          onClick={() => (live.phase === "paused" ? resumeRecording() : pauseRecording())}
        >
          <Pause className="mx-auto size-4" />
        </button>
        <button type="button" className="h-12 rounded-2xl bg-surface-2 text-sm font-semibold" onClick={() => void stopAndSave()}>
          <Square className="mx-auto size-4" />
        </button>
        <button type="button" className="h-12 rounded-2xl bg-surface-2 text-sm font-semibold" onClick={panic}>
          Panic
        </button>
      </div>
      {live.phase !== "idle" && (
        <p className="mt-2 text-sm text-red">{live.noteCount} notas · a gravação continua se você sair desta aba.</p>
      )}

      <fieldset className="mt-4 rounded-card bg-surface p-4 ring-1 ring-line">
        <legend className="px-1 text-sm font-semibold">Visualização do sustain</legend>
        <p className="text-xs leading-relaxed text-muted">Só muda a luz das teclas. O arquivo MIDI guarda o pedal, a velocity e o Note Off originais.</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button type="button" className={cn("h-11 rounded-2xl text-sm font-semibold", mode === "finger" ? "bg-blue text-white" : "bg-surface-2")} onClick={() => onMode("finger")}>
            Ignorar sustain
          </button>
          <button type="button" className={cn("h-11 rounded-2xl text-sm font-semibold", mode === "pedal" ? "bg-blue text-white" : "bg-surface-2")} onClick={() => onMode("pedal")}>
            Mostrar sustain
          </button>
        </div>
      </fieldset>

      {active && (
        <section className="mt-4 rounded-card bg-surface p-4 ring-1 ring-line">
          <h2 className="font-semibold">{active.name}</h2>
          <input
            className="mt-3 w-full accent-blue"
            type="range"
            min={0}
            max={Math.max(1, active.durationMs)}
            value={Math.min(active.durationMs, playMs)}
            onChange={(event) => {
              const time = Number(event.target.value);
              playerRef.current?.seek(time);
              playerRef.current?.tick(stage);
              setPlayMs(time);
            }}
          />
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="h-11 rounded-2xl bg-blue px-4 text-sm font-semibold text-white"
              onClick={() => {
                const player = playerRef.current;
                if (!player) return;
                if (player.playing) {
                  player.pause();
                  setPlaying(false);
                } else {
                  const start = active.markIn != null && playMs <= (active.markIn ?? 0) ? active.markIn : playMs;
                  player.play(playMs >= player.duration ? active.markIn ?? 0 : start);
                  setPlaying(true);
                }
              }}
            >
              {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
            </button>
            <button type="button" className="h-11 rounded-2xl bg-surface-2 px-3 text-sm" onClick={() => { playerRef.current?.pause(); playerRef.current?.seek(active.markIn ?? 0); setPlayMs(active.markIn ?? 0); setPlaying(false); }}>
              Início
            </button>
            <button type="button" className="h-11 rounded-2xl bg-surface-2 px-3 text-sm" onClick={() => { const next = Math.max(0, playMs - 5000); playerRef.current?.seek(next); setPlayMs(next); }}>
              −5s
            </button>
            <button type="button" className="h-11 rounded-2xl bg-surface-2 px-3 text-sm" onClick={() => { const next = Math.min(active.durationMs, playMs + 5000); playerRef.current?.seek(next); setPlayMs(next); }}>
              +5s
            </button>
            <label className="flex h-11 items-center gap-2 rounded-2xl bg-surface-2 px-3 text-sm">
              Velocidade
              <select
                className="bg-transparent"
                value={rate}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  setRate(next);
                  playerRef.current?.setRate(next);
                }}
              >
                {[0.5, 0.75, 1, 1.25, 1.5].map((value) => (
                  <option key={value} value={value}>{value}x</option>
                ))}
              </select>
            </label>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="h-10 rounded-2xl bg-surface-2 px-3 text-xs font-semibold" onClick={() => void updateTake({ ...active, markIn: playMs })}>
              Marcar início {active.markIn == null ? "" : formatClock(active.markIn)}
            </button>
            <button type="button" className="h-10 rounded-2xl bg-surface-2 px-3 text-xs font-semibold" onClick={() => void updateTake({ ...active, markOut: playMs })}>
              Marcar final {active.markOut == null ? "" : formatClock(active.markOut)}
            </button>
            <button
              type="button"
              className="h-10 rounded-2xl bg-surface-2 px-3 text-xs font-semibold"
              onClick={() => {
                if (active.markIn == null || active.markOut == null) return;
                playerRef.current?.seek(active.markIn);
                playerRef.current?.play(active.markIn);
                rangePlay.current = true;
                setPlayMs(active.markIn);
                setPlaying(true);
              }}
            >
              Ouvir trecho
            </button>
          </div>
          <p className="mt-2 text-xs text-muted">
            {active.markIn != null && active.markOut != null
              ? `Trecho ${formatClock(active.markIn)} – ${formatClock(active.markOut)}. O MIDI original continua inteiro.`
              : "Sem trecho marcado: a exportação usa a música inteira."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {(["720", "1080"] as const).map((size) => (
              <button key={size} type="button" className={cn("h-10 rounded-2xl px-3 text-xs font-semibold", videoSize === size ? "bg-blue text-white" : "bg-surface-2")} onClick={() => setVideoSize(size)}>
                {size}p
              </button>
            ))}
            {([30, 60] as const).map((fps) => (
              <button key={fps} type="button" className={cn("h-10 rounded-2xl px-3 text-xs font-semibold", videoFps === fps ? "bg-blue text-white" : "bg-surface-2")} onClick={() => setVideoFps(fps)}>
                {fps} fps
              </button>
            ))}
            {(["16:9", "9:16"] as const).map((aspect) => (
              <button key={aspect} type="button" className={cn("h-10 rounded-2xl px-3 text-xs font-semibold", videoAspect === aspect ? "bg-blue text-white" : "bg-surface-2")} onClick={() => setVideoAspect(aspect)}>
                {aspect}
              </button>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="h-11 rounded-2xl bg-surface-2 px-3 text-sm font-semibold" onClick={() => exportMidi(active, false)}>
              Exportar MIDI
            </button>
            <button type="button" className="h-11 rounded-2xl bg-surface-2 px-3 text-sm font-semibold" onClick={() => exportMidi(active, true)}>
              MIDI do trecho
            </button>
            <button type="button" className="h-11 rounded-2xl bg-red px-3 text-sm font-semibold text-white" onClick={() => void exportVideo(active)} disabled={exporting > 0}>
              {exporting > 0 ? `Vídeo ${Math.round(exporting * 100)}%` : "Exportar MP4"}
            </button>
          </div>
          {readyVideo && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl bg-surface-2 p-3">
              <a
                href={readyVideo.url}
                download={readyVideo.name}
                className="inline-flex h-11 items-center rounded-2xl bg-blue px-4 text-sm font-semibold text-white"
              >
                Baixar MP4
              </a>
              {typeof navigator !== "undefined" && navigator.canShare?.({ files: [readyVideo.file] }) && (
                <button type="button" className="h-11 rounded-2xl bg-surface px-4 text-sm font-semibold" onClick={() => void shareVideo(readyVideo)}>
                  Compartilhar (CapCut)
                </button>
              )}
              <span className="text-xs text-muted">{readyVideo.name}</span>
            </div>
          )}
        </section>
      )}

      {message && <p className="mt-4 rounded-2xl bg-surface-2 px-4 py-3 text-sm">{message}</p>}

      <div className="mt-6 flex items-center justify-between">
        <h2 className="font-display text-2xl tracking-wide">Gravações salvas</h2>
        <label className="h-10 cursor-pointer rounded-2xl bg-surface-2 px-3 text-sm font-semibold leading-10">
          Importar .mid
          <input className="sr-only" type="file" accept=".mid,audio/midi" onChange={(event) => void importFile(event.target.files?.[0])} />
        </label>
      </div>
      {!takes.length && <p className="mt-3 text-sm text-muted">Quando você parar uma gravação, o .mid aparece aqui, mesmo sem internet.</p>}
      <div className="mt-3 flex flex-col gap-3">
        {takes.map((take) => (
          <article key={take.id} className="rounded-card bg-surface p-4 ring-1 ring-line">
            <button type="button" className="w-full text-left" onClick={() => ensurePlayer(take)}>
              <span className="block font-semibold">{take.name}</span>
              <span className="mt-1 block text-sm text-muted">
                {formatDateTime(take.createdAt)} · {formatClock(take.durationMs)} · {take.noteCount} notas · {take.deviceName}
              </span>
            </button>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="h-10 rounded-2xl bg-blue px-3 text-xs font-semibold text-white" onClick={() => ensurePlayer(take)}>
                Reproduzir
              </button>
              <button
                type="button"
                className="h-10 rounded-2xl bg-surface-2 px-3 text-xs font-semibold"
                onClick={() => {
                  const name = window.prompt("Nome da gravação", take.name);
                  if (name?.trim()) void updateTake({ ...take, name: name.trim() });
                }}
              >
                Renomear
              </button>
              <button
                type="button"
                className="h-10 rounded-2xl bg-surface-2 px-3 text-xs font-semibold"
                onClick={() => {
                  const copy: TakeRecord = { ...take, id: crypto.randomUUID(), name: `${take.name} cópia`, createdAt: Date.now(), events: take.events.map((event) => ({ ...event })) };
                  void db.putTake(copy).then(reload);
                }}
              >
                Duplicar
              </button>
              <button type="button" className="h-10 rounded-2xl bg-surface-2 px-3 text-xs font-semibold" onClick={() => exportMidi(take, false)}>
                Exportar
              </button>
              <button
                type="button"
                className="h-10 rounded-2xl bg-surface-2 px-3 text-xs font-semibold text-red"
                onClick={() => {
                  if (confirmId !== take.id) {
                    setConfirmId(take.id);
                    return;
                  }
                  void db.deleteTake(take.id).then(() => {
                    if (activeId === take.id) {
                      playerRef.current = null;
                      setActiveId(null);
                    }
                    setConfirmId(null);
                    return reload();
                  });
                }}
              >
                {confirmId === take.id ? "Confirmar exclusão" : "Excluir"}
              </button>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}