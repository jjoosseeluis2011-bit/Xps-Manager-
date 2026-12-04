import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assignStatuses, bucketForExt, duplicateKey, isEntering, type PhoneScanItem } from "./phone-scan.ts";

describe("phone scan dedupe", () => {
  it("keeps one file when the name and size match", () => {
    const statuses = assignStatuses(
      [
        { name: "Piano.svz", size: 100 },
        { name: "piano.svz", size: 100 },
        { name: "piano.svz", size: 180 },
      ],
      [],
    );
    assert.deepEqual(statuses, ["keep", "duplicate", "keep"]);
  });

  it("drops a file that is already in the library with the same name and size", () => {
    const statuses = assignStatuses(
      [
        { name: "coro.wav", size: 20 },
        { name: "coro.wav", size: 20 },
      ],
      [{ name: "Coro.WAV", size: 20 }],
    );
    assert.deepEqual(statuses, ["stored", "stored"]);
  });

  it("treats a different size as another file", () => {
    assert.notEqual(duplicateKey("tom.svz", 10), duplicateKey("tom.svz", 11));
  });
});

describe("phone scan routing", () => {
  it("sends keyboard formats to their libraries and the rest to custom", () => {
    assert.equal(bucketForExt("svz"), "svz");
    assert.equal(bucketForExt("sf2"), "sf2");
    assert.equal(bucketForExt("svd"), "svd");
    assert.equal(bucketForExt("aiff"), "wav");
    assert.equal(bucketForExt("pdf"), "custom");
  });

  it("can leave other formats out of the confirm step", () => {
    const row = (bucket: PhoneScanItem["bucket"], status: PhoneScanItem["status"]): PhoneScanItem => ({
      id: bucket,
      name: "a",
      size: 1,
      ext: bucket,
      relativePath: "a",
      bucket,
      status,
    });
    assert.equal(isEntering(row("svz", "keep"), false), true);
    assert.equal(isEntering(row("custom", "keep"), false), false);
    assert.equal(isEntering(row("custom", "keep"), true), true);
    assert.equal(isEntering(row("svz", "duplicate"), true), false);
  });
});
