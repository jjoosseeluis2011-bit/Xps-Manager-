export type SustainMode = "finger" | "pedal";

/** Compact MIDI event. `a`/`b` depend on kind: note+vel, cc+value, or pitch in `b` (−8192..8191). */
export interface MidiEvent {
  t: number;
  kind: "noteon" | "noteoff" | "cc" | "pitch" | "program" | "pressure" | "after";
  ch: number;
  a: number;
  b: number;
}

export interface TakeRecord {
  id: string;
  name: string;
  createdAt: number;
  durationMs: number;
  noteCount: number;
  deviceName: string;
  markIn: number | null;
  markOut: number | null;
  events: MidiEvent[];
}

export interface MidiSnap {
  phase: "idle" | "recording" | "paused";
  elapsedMs: number;
  connected: boolean;
  deviceName: string;
  statusLine: string;
  exclusiveNote: string;
  error: string;
  noteCount: number;
  source: "none" | "web" | "native";
}
