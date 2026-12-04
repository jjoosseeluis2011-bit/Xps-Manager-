import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blankStage, createCursor } from "./engine.ts";
import { decodeSmf, encodeSmf, sliceEvents } from "./smf.ts";
import type { MidiEvent } from "./types.ts";

const song: MidiEvent[] = [
  { t: 0, kind: "noteon", ch: 0, a: 60, b: 100 },
  { t: 0, kind: "noteon", ch: 0, a: 64, b: 80 },
  { t: 40, kind: "cc", ch: 0, a: 1, b: 30 },
  { t: 50, kind: "cc", ch: 0, a: 64, b: 127 },
  { t: 80, kind: "pitch", ch: 0, a: 0, b: 2048 },
  { t: 120, kind: "noteoff", ch: 0, a: 60, b: 0 },
  { t: 120, kind: "noteoff", ch: 0, a: 64, b: 0 },
  { t: 200, kind: "cc", ch: 0, a: 64, b: 0 },
];

describe("standard midi file", () => {
  it("roundtrips notes, modulation, sustain and pitch bend", () => {
    const back = decodeSmf(encodeSmf(song, 800));
    assert.equal(back.events.length, song.length);
    song.forEach((event, index) => {
      const got = back.events[index];
      assert.equal(got.kind, event.kind);
      assert.equal(got.a, event.a);
      assert.equal(got.b, event.b);
      assert.ok(Math.abs(got.t - event.t) <= 2);
    });
    assert.ok(back.durationMs >= 200 - 2);
  });

  it("slices a range without dropping a note that was already held", () => {
    const clip = sliceEvents(song, 100, 180);
    assert.ok(clip.events.some((event) => event.kind === "noteon" && event.a === 60 && event.t === 0));
    assert.ok(clip.events.some((event) => event.kind === "noteoff" && event.a === 60));
    assert.equal(clip.durationMs, 80);
  });
});

describe("sustain visual", () => {
  it("turns the key off at note off when sustain is ignored", () => {
    const into = blankStage();
    const cursor = createCursor(song, "finger");
    cursor.seek(150, into);
    assert.equal(into.vel[60], 0);
    assert.equal(into.sustain, true);
  });

  it("keeps the key lit while the pedal holds it", () => {
    const into = blankStage();
    const cursor = createCursor(song, "pedal");
    cursor.seek(150, into);
    assert.ok(into.vel[60] > 0);
    cursor.seek(220, into);
    assert.equal(into.vel[60], 0);
  });
});
