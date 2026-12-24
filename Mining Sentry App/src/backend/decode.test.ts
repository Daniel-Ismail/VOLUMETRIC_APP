import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeSnapshot, MAGIC } from "./decode";
import { encodeSnapshot } from "./encode";
import type { SnapshotHead } from "./types";

const fixture = new Uint8Array(readFileSync(join(__dirname, "__fixtures__", "snapshot.bin")));

/** The bytes of a typed array, for a bit-exact comparison. */
function bytesOf(a: Float32Array | Uint8Array): Uint8Array {
  return new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
}

test("decodes the committed fixture", () => {
  const s = decodeSnapshot(fixture);
  expect(s).not.toBeNull();
  if (!s) return;
  expect(s.n).toBe(3);
  expect(s.res).toBe(8);
  expect(s.arrays.surface.length).toBe(s.nx * s.ny);
  expect(s.arrays.surface).toBeInstanceOf(Float32Array);
  expect(s.arrays.removed).toBeInstanceOf(Uint8Array);
  expect(s.arrays.zone_h.length).toBe(s.n * s.res * s.res);
  expect(typeof s.link.text).toBe("string");
  const tones = ["ink", "muted", "ok", "warn", "bad", "accent"];
  for (const w of s.warnings.active) {
    expect(typeof w.key).toBe("string");
    expect(typeof w.text).toBe("string");
    expect(tones).toContain(w.tone);
  }
  expect(Object.keys(s.arrays)).toEqual([
    "surface", "profile", "xs", "ys", "zone_h", "raw", "avg", "removed", "blocked",
    "tare_dist", "tare_live", "spark_load", "spark_flow",
  ]);
});

test("returns null for an empty frame and a truncated buffer", () => {
  const empty = new Uint8Array(16);
  empty.set(MAGIC, 0);
  new DataView(empty.buffer).setBigUint64(8, 15n, true);
  expect(decodeSnapshot(empty)).toBeNull();
  expect(decodeSnapshot(fixture.subarray(0, fixture.length - 1))).toBeNull();
  expect(decodeSnapshot(fixture.subarray(0, 40))).toBeNull();
  expect(decodeSnapshot(new Uint8Array(0))).toBeNull();
  const badMagic = Uint8Array.from(fixture);
  badMagic[0] = 0x58;
  expect(decodeSnapshot(badMagic)).toBeNull();
});

test("encode and decode round-trip", () => {
  const original = decodeSnapshot(fixture);
  expect(original).not.toBeNull();
  if (!original) return;
  const surface = new Float32Array([1.5, Number.NaN, -0, 800, -3.25e-7]);
  const removed = new Uint8Array([0, 1, 255]);
  const { arrays: _decoded, ...rest } = original;
  const head: SnapshotHead = {
    ...rest,
    seq: 42,
    arrays: [
      { name: "surface", kind: 1, count: surface.length },
      { name: "removed", kind: 2, count: removed.length },
    ],
  };
  const bytes = encodeSnapshot(head, [
    ["surface", surface],
    ["removed", removed],
  ]);
  const back = decodeSnapshot(bytes);
  expect(back).not.toBeNull();
  if (!back) return;
  expect(back.seq).toBe(42);
  expect(back.link).toEqual(original.link);
  expect(back.warnings).toEqual(original.warnings);
  expect(back.arrays.surface).toBeInstanceOf(Float32Array);
  expect(back.arrays.removed).toBeInstanceOf(Uint8Array);
  expect(bytesOf(back.arrays.surface)).toEqual(bytesOf(surface));
  expect(bytesOf(back.arrays.removed)).toEqual(bytesOf(removed));
  expect(Number.isNaN(back.arrays.surface[1])).toBe(true);
  expect(Object.is(back.arrays.surface[2], -0)).toBe(true);
});
