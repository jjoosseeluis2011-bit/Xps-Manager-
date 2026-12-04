import type { MidiEvent } from "./types";

const PPQ = 480;
const TEMPO = 500_000;

function vlq(value: number): number[] {
  let n = Math.max(0, value | 0);
  const out = [n & 0x7f];
  n >>= 7;
  while (n > 0) {
    out.unshift((n & 0x7f) | 0x80);
    n >>= 7;
  }
  return out;
}

function readVlq(bytes: Uint8Array, pos: { i: number }): number {
  let value = 0;
  for (let guard = 0; guard < 5; guard += 1) {
    if (pos.i >= bytes.length) break;
    const byte = bytes[pos.i];
    pos.i += 1;
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) break;
  }
  return value;
}

function msToTick(ms: number): number {
  return Math.round((ms * PPQ * 1000) / TEMPO);
}

function messageOf(event: MidiEvent): number[] {
  const ch = event.ch & 0x0f;
  if (event.kind === "noteon") return [0x90 | ch, event.a & 0x7f, event.b & 0x7f];
  if (event.kind === "noteoff") return [0x80 | ch, event.a & 0x7f, event.b & 0x7f];
  if (event.kind === "cc") return [0xb0 | ch, event.a & 0x7f, event.b & 0x7f];
  if (event.kind === "program") return [0xc0 | ch, event.a & 0x7f];
  if (event.kind === "pressure") return [0xd0 | ch, event.a & 0x7f];
  if (event.kind === "after") return [0xa0 | ch, event.a & 0x7f, event.b & 0x7f];
  const bent = Math.max(0, Math.min(16383, (event.b | 0) + 8192));
  return [0xe0 | ch, bent & 0x7f, (bent >> 7) & 0x7f];
}

export function orderEvents(events: MidiEvent[]): MidiEvent[] {
  return events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => a.event.t - b.event.t || a.index - b.index)
    .map((item) => item.event);
}

export function countNotes(events: MidiEvent[]): number {
  return events.filter((event) => event.kind === "noteon" && event.b > 0).length;
}

export function encodeSmf(events: MidiEvent[], durationMs: number): Uint8Array {
  const ordered = orderEvents(events);
  const body: number[] = [0x00, 0xff, 0x51, 0x03, (TEMPO >> 16) & 0xff, (TEMPO >> 8) & 0xff, TEMPO & 0xff];
  let last = 0;
  for (const event of ordered) {
    const tick = msToTick(Math.max(0, event.t));
    body.push(...vlq(Math.max(0, tick - last)), ...messageOf(event));
    last = tick;
  }
  const end = msToTick(Math.max(durationMs, ordered.at(-1)?.t ?? 0));
  body.push(...vlq(Math.max(0, end - last)), 0xff, 0x2f, 0x00);
  const out = new Uint8Array(22 + body.length);
  const view = new DataView(out.buffer);
  out.set([0x4d, 0x54, 0x68, 0x64], 0);
  view.setUint32(4, 6);
  view.setUint16(8, 0);
  view.setUint16(10, 1);
  view.setUint16(12, PPQ);
  out.set([0x4d, 0x54, 0x72, 0x6b], 14);
  view.setUint32(18, body.length);
  out.set(body, 22);
  return out;
}

function dataLength(status: number): number {
  const hi = status & 0xf0;
  if (hi === 0xc0 || hi === 0xd0) return 1;
  if (hi >= 0x80 && hi <= 0xe0) return 2;
  return 0;
}

function pushChannel(events: MidiEvent[], t: number, status: number, data: Uint8Array, at: number) {
  const kindHi = status & 0xf0;
  const ch = status & 0x0f;
  const a = data[at] ?? 0;
  const b = data[at + 1] ?? 0;
  if (kindHi === 0x90 && b > 0) events.push({ t, kind: "noteon", ch, a, b });
  else if (kindHi === 0x90 || kindHi === 0x80) events.push({ t, kind: "noteoff", ch, a, b: kindHi === 0x80 ? b : 0 });
  else if (kindHi === 0xb0) events.push({ t, kind: "cc", ch, a, b });
  else if (kindHi === 0xe0) events.push({ t, kind: "pitch", ch, a: 0, b: ((a & 0x7f) | ((b & 0x7f) << 7)) - 8192 });
  else if (kindHi === 0xc0) events.push({ t, kind: "program", ch, a, b: 0 });
  else if (kindHi === 0xd0) events.push({ t, kind: "pressure", ch, a, b: 0 });
  else if (kindHi === 0xa0) events.push({ t, kind: "after", ch, a, b });
}

function parseTrack(bytes: Uint8Array, start: number, length: number, into: MidiEvent[]) {
  const end = Math.min(bytes.length, start + length);
  const pos = { i: start };
  let tick = 0;
  let running = 0;
  let tempo = TEMPO;
  let tempoTick = 0;
  let tempoMs = 0;
  const msAt = (atTick: number) => tempoMs + ((atTick - tempoTick) * tempo) / (PPQ * 1000);
  while (pos.i < end) {
    tick += readVlq(bytes, pos);
    if (pos.i >= end) break;
    let status: number;
    if (bytes[pos.i] & 0x80) {
      status = bytes[pos.i];
      pos.i += 1;
      if (status < 0xf0) running = status;
    } else if (running) {
      status = running;
    } else break;
    const t = Math.round(msAt(tick));
    if (status === 0xff) {
      const type = bytes[pos.i] ?? 0;
      pos.i += 1;
      const len = readVlq(bytes, pos);
      if (type === 0x51 && len >= 3 && pos.i + 2 < end) {
        tempoMs = msAt(tick);
        tempoTick = tick;
        tempo = ((bytes[pos.i] << 16) | (bytes[pos.i + 1] << 8) | bytes[pos.i + 2]) >>> 0;
      }
      pos.i += len;
      if (type === 0x2f) break;
      continue;
    }
    if (status === 0xf0 || status === 0xf7) {
      running = 0;
      const len = readVlq(bytes, pos);
      pos.i += len;
      continue;
    }
    if (status >= 0xf0) continue;
    const size = dataLength(status);
    if (!size || pos.i + size > end) break;
    pushChannel(into, t, status, bytes, pos.i);
    pos.i += size;
  }
}

export function decodeSmf(bytes: Uint8Array): { events: MidiEvent[]; durationMs: number } {
  if (bytes.length < 22) throw new Error("Arquivo MIDI curto demais.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const head = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (head !== "MThd") throw new Error("Isto não é um arquivo MIDI padrão.");
  const tracks = view.getUint16(10);
  const events: MidiEvent[] = [];
  let pos = 14;
  for (let track = 0; track < tracks && pos + 8 <= bytes.length; track += 1) {
    const id = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
    const length = view.getUint32(pos + 4);
    pos += 8;
    if (id === "MTrk") parseTrack(bytes, pos, length, events);
    pos += length;
  }
  const ordered = orderEvents(events);
  return { events: ordered, durationMs: ordered.at(-1)?.t ?? 0 };
}

/** New file for a range. Does not mutate the original event list. */
export function sliceEvents(events: MidiEvent[], startMs: number, endMs: number): { events: MidiEvent[]; durationMs: number } {
  const ordered = orderEvents(events);
  const start = Math.max(0, startMs);
  const end = Math.max(start, endMs);
  const held = new Map<string, MidiEvent>();
  const controls = new Map<string, MidiEvent>();
  const pitches = new Map<number, MidiEvent>();
  const body: MidiEvent[] = [];
  for (const event of ordered) {
    if (event.t < start) {
      if (event.kind === "noteon" && event.b > 0) held.set(`${event.ch}:${event.a}`, event);
      else if (event.kind === "noteon" || event.kind === "noteoff") held.delete(`${event.ch}:${event.a}`);
      else if (event.kind === "cc") controls.set(`${event.ch}:${event.a}`, event);
      else if (event.kind === "pitch") pitches.set(event.ch, event);
      continue;
    }
    if (event.t > end) break;
    body.push({ ...event, t: event.t - start });
  }
  const head: MidiEvent[] = [];
  for (const event of held.values()) head.push({ ...event, t: 0, kind: "noteon" });
  for (const event of controls.values()) head.push({ ...event, t: 0 });
  for (const event of pitches.values()) head.push({ ...event, t: 0 });
  const sounding = new Map(held);
  for (const event of ordered) {
    if (event.t < start || event.t > end) continue;
    if (event.kind === "noteon" && event.b > 0) sounding.set(`${event.ch}:${event.a}`, event);
    else if (event.kind === "noteon" || event.kind === "noteoff") sounding.delete(`${event.ch}:${event.a}`);
  }
  const durationMs = end - start;
  const tail: MidiEvent[] = [];
  for (const event of sounding.values()) tail.push({ t: durationMs, kind: "noteoff", ch: event.ch, a: event.a, b: 0 });
  return { events: orderEvents([...head, ...body, ...tail]), durationMs };
}
