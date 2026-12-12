// The snapshot decoder. Layout (little-endian): the magic "MSNP", a u32 head length, the head
// as JSON (UTF-8), then every array that `head.arrays` lists, in that order, as a u8 kind
// (1 = f32, 2 = u8), a u32 element count and the values. A head length of 0 is the empty frame
// "nothing new": the magic, 0 and a u64 sequence number.

import type { ArrayDesc, Snapshot, SnapshotHead } from "./types";

/** The first four bytes of every snapshot: "MSNP". */
export const MAGIC = new Uint8Array([0x4d, 0x53, 0x4e, 0x50]);

/** Kind byte of an array of f32. */
export const KIND_F32 = 1;
/** Kind byte of an array of u8. */
export const KIND_U8 = 2;

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** The host stores numbers little-endian, so f32 bytes can be copied as they are. */
const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/** `count` f32 values from `bytes` at `offset`, bit for bit (NaN payloads included). */
function readF32(bytes: Uint8Array, offset: number, count: number): Float32Array {
  const out = new Float32Array(count);
  if (LITTLE_ENDIAN) {
    new Uint8Array(out.buffer).set(bytes.subarray(offset, offset + 4 * count));
  } else {
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 4 * count);
    for (let i = 0; i < count; i++) out[i] = view.getFloat32(4 * i, true);
  }
  return out;
}

function isArrayDesc(d: unknown): d is ArrayDesc {
  if (typeof d !== "object" || d === null) return false;
  const a = d as Record<string, unknown>;
  return typeof a.name === "string" && typeof a.count === "number";
}

/**
 * The snapshot in `bytes`; null for the empty frame and for a buffer that is short, has a
 * wrong magic, a head that does not parse, an unknown array kind or an array that does not
 * fit the bytes left. Head and arrays always come from the same buffer.
 */
export function decodeSnapshot(bytes: Uint8Array): Snapshot | null {
  try {
    if (bytes.length < 8) return null;
    for (let i = 0; i < MAGIC.length; i++) if (bytes[i] !== MAGIC[i]) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const headLen = view.getUint32(4, true);
    if (headLen === 0 || 8 + headLen > bytes.length) return null;
    const head = JSON.parse(utf8.decode(bytes.subarray(8, 8 + headLen))) as SnapshotHead;
    if (typeof head !== "object" || head === null || !Array.isArray(head.arrays)) return null;

    const arrays: Record<string, Float32Array | Uint8Array> = {};
    let at = 8 + headLen;
    for (const desc of head.arrays) {
      if (!isArrayDesc(desc) || at + 5 > bytes.length) return null;
      const kind = bytes[at];
      const count = view.getUint32(at + 1, true);
      at += 5;
      if (kind !== desc.kind || count !== desc.count) return null;
      if (kind === KIND_F32) {
        if (at + 4 * count > bytes.length) return null;
        arrays[desc.name] = readF32(bytes, at, count);
        at += 4 * count;
      } else if (kind === KIND_U8) {
        if (at + count > bytes.length) return null;
        arrays[desc.name] = new Uint8Array(bytes.subarray(at, at + count));
        at += count;
      } else {
        return null;
      }
    }
    return { ...head, arrays };
  } catch {
    return null;
  }
}
