// The snapshot encoder, the mirror of the backend's: the mock backend publishes with it.

import { KIND_F32, KIND_U8, MAGIC } from "./decode";
import type { SnapshotHead } from "./types";

const utf8 = new TextEncoder();

/** The bytes of a typed array as they are in memory. */
function rawBytes(a: Float32Array | Uint8Array): Uint8Array {
  return new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
}

const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/**
 * The snapshot of `head` and `arrays`, written in the order given. `head.arrays` should
 * describe `arrays`; it is written as it is.
 */
export function encodeSnapshot(
  head: SnapshotHead,
  arrays: [string, Float32Array | Uint8Array][],
): Uint8Array {
  const json = utf8.encode(JSON.stringify(head));
  const body = arrays.reduce((sum, [, a]) => sum + 5 + a.byteLength, 0);
  const out = new Uint8Array(8 + json.length + body);
  const view = new DataView(out.buffer);
  out.set(MAGIC, 0);
  view.setUint32(4, json.length, true);
  out.set(json, 8);
  let at = 8 + json.length;
  for (const [, a] of arrays) {
    const f32 = a instanceof Float32Array;
    out[at] = f32 ? KIND_F32 : KIND_U8;
    view.setUint32(at + 1, a.length, true);
    at += 5;
    if (f32 && !LITTLE_ENDIAN) {
      for (let i = 0; i < a.length; i++) view.setFloat32(at + 4 * i, a[i], true);
    } else {
      out.set(rawBytes(a), at);
    }
    at += a.byteLength;
  }
  return out;
}
