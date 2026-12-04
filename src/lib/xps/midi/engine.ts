import { orderEvents } from "./smf.ts";
import type { MidiEvent, SustainMode } from "./types";

export interface StageState {
  vel: Uint8Array;
  pitch: number;
  mod: number;
  sustain: boolean;
}

export function blankStage(): StageState {
  return { vel: new Uint8Array(128), pitch: 0, mod: 0, sustain: false };
}

export function formatClock(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Finger mode lights a key only between Note On and Note Off.
 * Pedal mode keeps it lit after Note Off while CC64 is down. MIDI bytes are never edited here.
 */
export function createCursor(source: MidiEvent[], mode: SustainMode) {
  const finger = new Uint8Array(128);
  const sustained = new Uint8Array(128);
  let index = 0;
  let time = -1;
  let sustain = false;
  let pitch = 0;
  let mod = 0;
  let visual: SustainMode = mode;

  const reset = () => {
    finger.fill(0);
    sustained.fill(0);
    index = 0;
    time = -1;
    sustain = false;
    pitch = 0;
    mod = 0;
  };

  const apply = (event: MidiEvent) => {
    if (event.kind === "noteon" && event.b > 0) {
      finger[event.a] = event.b;
      sustained[event.a] = 0;
    } else if (event.kind === "noteoff" || event.kind === "noteon") {
      const vel = finger[event.a] || sustained[event.a] || 100;
      finger[event.a] = 0;
      sustained[event.a] = sustain ? vel : 0;
    } else if (event.kind === "cc" && event.a === 64) {
      sustain = event.b >= 64;
      if (!sustain) sustained.fill(0);
    } else if (event.kind === "cc" && event.a === 1) {
      mod = event.b;
    } else if (event.kind === "cc" && event.a === 123) {
      finger.fill(0);
      if (!sustain) sustained.fill(0);
    } else if (event.kind === "pitch") {
      pitch = event.b;
    }
  };

  return {
    setMode(next: SustainMode) {
      visual = next;
    },
    seek(ms: number, into: StageState) {
      if (ms < time) reset();
      while (index < source.length && source[index].t <= ms) {
        apply(source[index]);
        index += 1;
      }
      time = ms;
      into.pitch = pitch;
      into.mod = mod;
      into.sustain = sustain;
      for (let note = 0; note < 128; note += 1) {
        into.vel[note] = finger[note] || (visual === "pedal" ? sustained[note] : 0);
      }
    },
  };
}

export class TakePlayer {
  rate = 1;
  playing = false;
  duration: number;
  private from = 0;
  private anchor = 0;
  private cursor: ReturnType<typeof createCursor>;

  constructor(events: MidiEvent[], duration: number, mode: SustainMode) {
    this.duration = duration;
    this.cursor = createCursor(orderEvents(events), mode);
  }

  setMode(mode: SustainMode) {
    this.cursor.setMode(mode);
  }

  current() {
    if (!this.playing) return this.from;
    return Math.min(this.duration, this.from + (performance.now() - this.anchor) * this.rate);
  }

  play(from = this.current()) {
    this.from = Math.max(0, Math.min(this.duration, from));
    this.anchor = performance.now();
    this.playing = true;
  }

  pause() {
    this.from = this.current();
    this.playing = false;
  }

  seek(ms: number) {
    this.from = Math.max(0, Math.min(this.duration, ms));
    if (this.playing) this.anchor = performance.now();
  }

  setRate(rate: number) {
    this.from = this.current();
    this.rate = rate;
    if (this.playing) this.anchor = performance.now();
  }

  /** Advances from the performance clock, not from frame deltas. */
  tick(into: StageState) {
    let time = this.current();
    if (this.playing && time >= this.duration) {
      this.playing = false;
      this.from = this.duration;
      time = this.duration;
    }
    this.cursor.seek(time, into);
    return time;
  }
}
