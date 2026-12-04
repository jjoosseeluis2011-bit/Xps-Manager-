import { nativeCall } from "../usb";
import { blankStage, createCursor, type StageState } from "./engine";
import { countNotes, orderEvents } from "./smf";
import type { MidiEvent, MidiSnap, SustainMode } from "./types";

const SUSTAIN_KEY = "xps-sustain-visual";

export function loadSustain(): SustainMode {
  try {
    return localStorage.getItem(SUSTAIN_KEY) === "pedal" ? "pedal" : "finger";
  } catch {
    return "finger";
  }
}

export function saveSustain(mode: SustainMode) {
  try {
    localStorage.setItem(SUSTAIN_KEY, mode);
  } catch {
    /* private mode */
  }
}

export const stage: StageState = blankStage();

type Listener = () => void;
const listeners = new Set<Listener>();

let phase: MidiSnap["phase"] = "idle";
let elapsedMs = 0;
let connected = false;
let deviceName = "";
let statusLine = "Teclado USB desconectado. Você pode tocar e gravar no teclado da tela.";
let exclusiveNote = "No Android, o teclado USB MIDI costuma ficar com um aplicativo de cada vez. Se o Moises estiver usando o cabo, feche-o antes de gravar aqui.";
let error = "";
let noteCount = 0;
let source: MidiSnap["source"] = "none";
let snap: MidiSnap = build();

let events: MidiEvent[] = [];
let origin = 0;
let offset = 0;
let cursor = createCursor([], "finger");
let access: MIDIAccess | null = null;
let pollTimer = 0;
let clockTimer = 0;
let nativeSyncPerf = 0;
let nativeSyncMs = 0;

function build(): MidiSnap {
  return { phase, elapsedMs, connected, deviceName, statusLine, exclusiveNote, error, noteCount, source };
}

function emit() {
  snap = build();
  for (const listener of listeners) listener();
}

export function subscribeMidi(listener: Listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getMidiSnapshot() {
  return snap;
}

export function clockNow() {
  if (phase !== "recording") return offset;
  if (source === "native" && nativeSyncPerf) return nativeSyncMs + (performance.now() - nativeSyncPerf);
  return offset + (performance.now() - origin);
}

function stamp(perf = performance.now()) {
  if (phase !== "recording") return 0;
  if (source === "native" && nativeSyncPerf) return Math.max(0, nativeSyncMs + (perf - nativeSyncPerf));
  return Math.max(0, offset + (perf - origin));
}

function ingest(event: MidiEvent | null) {
  if (!event || phase !== "recording") {
    if (event) applyLive(event);
    return;
  }
  events.push(event);
  noteCount = countNotes(events);
  cursor.seek(event.t, stage);
  emit();
}

function applyLive(event: MidiEvent) {
  const ghost = createCursor([event], "finger");
  if (event.kind === "noteoff" || (event.kind === "noteon" && event.b === 0)) stage.vel[event.a] = 0;
  else if (event.kind === "noteon") stage.vel[event.a] = event.b;
  else ghost.seek(event.t, stage);
}

function onWebMessage(message: MIDIMessageEvent) {
  const data = message.data;
  if (!data || !data.length) return;
  const status = data[0];
  if (status < 0x80 || status >= 0xf0) return;
  const parsed = parseBytes(status, data[1] ?? 0, data[2] ?? 0, stamp(message.timeStamp));
  if (phase === "recording") ingest(parsed);
  else if (parsed) {
    if (parsed.kind === "noteon" && parsed.b > 0) stage.vel[parsed.a] = parsed.b;
    else if (parsed.kind === "noteoff" || parsed.kind === "noteon") stage.vel[parsed.a] = 0;
    else if (parsed.kind === "pitch") stage.pitch = parsed.b;
    else if (parsed.kind === "cc" && parsed.a === 1) stage.mod = parsed.b;
    else if (parsed.kind === "cc" && parsed.a === 64) stage.sustain = parsed.b >= 64;
  }
}

function bindInputs(midi: MIDIAccess) {
  const names: string[] = [];
  midi.inputs.forEach((input) => {
    input.onmidimessage = onWebMessage;
    if (input.name) names.push(input.name);
  });
  connected = names.length > 0;
  deviceName = names.join(", ");
  source = connected ? "web" : source === "native" ? "native" : "none";
  statusLine = connected
    ? `Conectado: ${deviceName}. A gravação usa o relógio do evento MIDI.`
    : "Nenhum teclado MIDI apareceu nesta porta. Confira o cabo e toque em conectar de novo.";
  emit();
}

export async function connectMidi() {
  error = "";
  if (typeof window !== "undefined" && window.XpsNative) {
    try {
      const status = await nativeCall<{ connected: boolean; name: string; note: string }>("midiStatus", {});
      connected = !!status.connected;
      deviceName = status.name || "";
      source = "native";
      statusLine = connected ? `USB MIDI: ${deviceName}` : "Nenhum teclado MIDI USB encontrado. Autorize o aparelho se o Android pedir.";
      exclusiveNote = status.note || exclusiveNote;
      if (!connected) {
        await nativeCall("midiRequest", {});
        // A permissão USB e a abertura da porta MIDI são assíncronas no Android.
        // Aguarda o resultado real em vez de informar conexão antes da hora.
        for (let attempt = 0; attempt < 40 && !connected; attempt += 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 250));
          const refreshed = await nativeCall<{ connected: boolean; name: string; note?: string }>("midiStatus", {});
          connected = !!refreshed.connected;
          deviceName = refreshed.name || deviceName;
          if (refreshed.note) exclusiveNote = refreshed.note;
        }
        statusLine = connected
          ? `USB MIDI conectado: ${deviceName}.`
          : "Aguardando autorização ou teclado MIDI. Confira a conexão USB e tente novamente.";
      }
      emit();
      return;
    } catch (reason) {
      error = reason instanceof Error ? reason.message : "Falha ao consultar o MIDI USB.";
      emit();
      return;
    }
  }
  if (!navigator.requestMIDIAccess) {
    error = "Este navegador não oferece MIDI USB. No aplicativo Android a captura usa a camada nativa. O teclado da tela continua gravando.";
    statusLine = error;
    emit();
    return;
  }
  try {
    access = await navigator.requestMIDIAccess({ sysex: false });
    access.onstatechange = () => {
      if (access) bindInputs(access);
    };
    bindInputs(access);
  } catch {
    error = "Permissão MIDI negada. Sem ela o cabo USB não entrega notas. O teclado da tela ainda grava.";
    statusLine = error;
    emit();
  }
}

export function playKey(note: number, velocity: number) {
  const event: MidiEvent = { t: stamp(), kind: "noteon", ch: 0, a: note, b: velocity };
  if (phase === "recording") ingest(event);
  else stage.vel[note] = velocity;
}

export function releaseKey(note: number) {
  const event: MidiEvent = { t: stamp(), kind: "noteoff", ch: 0, a: note, b: 0 };
  if (phase === "recording") ingest(event);
  else stage.vel[note] = 0;
}

export function moveWheel(kind: "pitch" | "mod", amount: number) {
  if (kind === "pitch") {
    const value = Math.round(amount * 16383) - 8192;
    stage.pitch = value;
    if (phase === "recording") ingest({ t: stamp(), kind: "pitch", ch: 0, a: 0, b: value });
  } else {
    const value = Math.round(amount * 127);
    stage.mod = value;
    if (phase === "recording") ingest({ t: stamp(), kind: "cc", ch: 0, a: 1, b: value });
  }
}

export function panic() {
  const time = stamp();
  for (let note = 0; note < 128; note += 1) {
    if (!stage.vel[note]) continue;
    if (phase === "recording") events.push({ t: time, kind: "noteoff", ch: 0, a: note, b: 0 });
    stage.vel[note] = 0;
  }
  stage.sustain = false;
  if (phase === "recording") {
    events.push({ t: time, kind: "cc", ch: 0, a: 123, b: 0 });
    noteCount = countNotes(events);
    emit();
  }
}

function ensureClock() {
  if (clockTimer) return;
  clockTimer = window.setInterval(() => {
    if (phase === "recording") {
      elapsedMs = clockNow();
      emit();
    }
  }, 200);
}

async function pollNative() {
  if (phase === "idle" || source !== "native") return;
  try {
    const packet = await nativeCall<{ now: number; events: MidiEvent[] }>("midiPoll", {});
    nativeSyncPerf = performance.now();
    nativeSyncMs = packet.now;
    for (const event of packet.events ?? []) ingest(event);
    elapsedMs = packet.now;
    emit();
  } catch (reason) {
    error = reason instanceof Error ? reason.message : "A leitura MIDI USB parou.";
    emit();
  }
}

export async function startRecording() {
  if (phase === "recording") return;
  error = "";
  events = [];
  noteCount = 0;
  cursor = createCursor(events, "finger");
  stage.vel.fill(0);
  if (typeof window !== "undefined" && window.XpsNative) {
    await nativeCall("midiStart", {});
    source = "native";
    const status = await nativeCall<{ connected: boolean; name: string }>("midiStatus", {});
    connected = !!status.connected;
    deviceName = status.name || deviceName;
    nativeSyncPerf = performance.now();
    nativeSyncMs = 0;
    if (!pollTimer) pollTimer = window.setInterval(() => void pollNative(), 300);
  } else if (access) {
    source = connected ? "web" : "none";
  }
  origin = performance.now();
  offset = 0;
  phase = "recording";
  elapsedMs = 0;
  statusLine = connected
    ? `Gravando de ${deviceName}. Pode trocar de aba. No Android a gravação segue num serviço em primeiro plano.`
    : "Gravando o teclado da tela. Nenhum teclado USB está entregando notas neste momento.";
  ensureClock();
  emit();
}

export function pauseRecording() {
  if (phase !== "recording") return;
  offset = clockNow();
  elapsedMs = offset;
  phase = "paused";
  if (source === "native") void nativeCall("midiPause", {}).catch(() => undefined);
  emit();
}

export function resumeRecording() {
  if (phase !== "paused") return;
  origin = performance.now();
  phase = "recording";
  if (source === "native") {
    void nativeCall("midiResume", {}).then(() => pollNative());
  }
  emit();
}

export async function stopRecording(): Promise<{ events: MidiEvent[]; durationMs: number; deviceName: string; noteCount: number } | null> {
  if (phase === "idle") return null;
  if (source === "native") {
    try {
      const packet = await nativeCall<{ now: number; events: MidiEvent[]; deviceName: string }>("midiStop", {});
      for (const event of packet.events ?? []) events.push(event);
      elapsedMs = Math.max(elapsedMs, packet.now || 0);
      if (packet.deviceName) deviceName = packet.deviceName;
    } catch (reason) {
      error = reason instanceof Error ? reason.message : "Não foi possível encerrar a gravação USB.";
    }
  }
  const durationMs = Math.max(clockNow(), elapsedMs, events.at(-1)?.t ?? 0);
  const recorded = orderEvents(events);
  phase = "idle";
  offset = 0;
  elapsedMs = 0;
  events = [];
  noteCount = 0;
  statusLine = recorded.length ? "Gravação salva na biblioteca deste aparelho." : statusLine;
  emit();
  if (!recorded.length) return null;
  return { events: recorded, durationMs, deviceName: deviceName || "Teclado da tela", noteCount: countNotes(recorded) };
}

export function parseBytes(status: number, a: number, b: number, t: number): MidiEvent | null {
  const hi = status & 0xf0;
  const ch = status & 0x0f;
  if (hi === 0x90 && b > 0) return { t, kind: "noteon", ch, a: a & 127, b: b & 127 };
  if (hi === 0x90 || hi === 0x80) return { t, kind: "noteoff", ch, a: a & 127, b: hi === 0x80 ? b & 127 : 0 };
  if (hi === 0xb0) return { t, kind: "cc", ch, a: a & 127, b: b & 127 };
  if (hi === 0xe0) return { t, kind: "pitch", ch, a: 0, b: ((a & 127) | ((b & 127) << 7)) - 8192 };
  if (hi === 0xc0) return { t, kind: "program", ch, a: a & 127, b: 0 };
  if (hi === 0xd0) return { t, kind: "pressure", ch, a: a & 127, b: 0 };
  if (hi === 0xa0) return { t, kind: "after", ch, a: a & 127, b: b & 127 };
  return null;
}
