import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeSnapshot } from "./decode";
import { newMockState, publish } from "./mock/scene";

// The mock must publish the same head as the engine: every key of the Rust-written fixture is
// in the mock's first snapshot and the other way round, at every depth.

const fixture = new Uint8Array(readFileSync(join(__dirname, "__fixtures__", "snapshot.bin")));

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) && !ArrayBuffer.isView(v);
}

/**
 * The keys one value has and the other lacks, as dotted paths ("kpis.texts.peak",
 * "sensors[0].health"). Objects are compared key by key, arrays by their first elements; an
 * array that is empty on one side only is named by its first element ("warnings.active[0]").
 * A value that is null or not an object on either side has no keys to compare.
 */
function keyDiff(a: unknown, b: unknown, path = ""): { missing: string[]; extra: string[] } {
  const missing: string[] = [];
  const extra: string[] = [];
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length && b.length) {
      const d = keyDiff(a[0], b[0], `${path}[0]`);
      missing.push(...d.missing);
      extra.push(...d.extra);
    } else if (a.length) missing.push(`${path}[0]`);
    else if (b.length) extra.push(`${path}[0]`);
  } else if (isRecord(a) && isRecord(b)) {
    for (const key of Object.keys(a)) {
      const at = path ? `${path}.${key}` : key;
      if (!(key in b)) missing.push(at);
      else {
        const d = keyDiff(a[key], b[key], at);
        missing.push(...d.missing);
        extra.push(...d.extra);
      }
    }
    for (const key of Object.keys(b)) if (!(key in a)) extra.push(path ? `${path}.${key}` : key);
  }
  return { missing, extra };
}

test("the mock's snapshot head has exactly the keys of the engine's", () => {
  const rust = decodeSnapshot(fixture);
  // No belt speed: the mock raises the no-speed warning, so the shape of a warning is compared
  // with the fixture's (a BELT WANDER).
  const st = newMockState();
  st.settings.speed = 0;
  const mock = decodeSnapshot(publish(st, 1, 0, 0));
  expect(rust).not.toBeNull();
  expect(mock).not.toBeNull();
  expect(mock!.warnings.active.map((w) => w.key)).toContain("no-speed");
  const { missing, extra } = keyDiff(rust, mock);
  expect({ "missing in the mock": missing, "only in the mock": extra }).toEqual({
    "missing in the mock": [],
    "only in the mock": [],
  });
});

test("the line about the sensors is the same in both", () => {
  const rust = decodeSnapshot(fixture)!;
  const mock = decodeSnapshot(publish(newMockState(), 1, 0, 0))!;
  expect(rust.header_subtitle).toMatch(/^3 × VL53L8CX 8×8 {2}· {2}/);
  expect(mock.header_subtitle).toBe(rust.header_subtitle);
});

test("the comparison names a key missing at any depth, in both directions", () => {
  const engine = { a: 1, kpis: { texts: { peak: "1" } }, sensors: [{ rate_hz: 1, health: ["x", "ok"] }] };
  const other = { a: 1, kpis: { texts: {} }, sensors: [{ health: ["x", "ok"], age: 0 }], b: 2 };
  expect(keyDiff(engine, other)).toEqual({
    missing: ["kpis.texts.peak", "sensors[0].rate_hz"],
    extra: ["sensors[0].age", "b"],
  });
  expect(keyDiff({ active: [{ key: "x" }] }, { active: [] })).toEqual({ missing: ["active[0]"], extra: [] });
  expect(keyDiff({ active: [] }, { active: [{ key: "x" }] })).toEqual({ missing: [], extra: ["active[0]"] });
  expect(keyDiff({ active: [] }, { active: [] })).toEqual({ missing: [], extra: [] });
});
