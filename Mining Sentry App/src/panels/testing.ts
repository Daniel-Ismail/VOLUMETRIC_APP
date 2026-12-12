// Shared set-up of the panel tests: the committed snapshot and the mock's settings record.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeSnapshot } from "../backend/decode";
import { mockBackend } from "../backend/mock";
import type { Settings, Snapshot } from "../backend/types";

const fixture = new Uint8Array(
  readFileSync(join(__dirname, "..", "backend", "__fixtures__", "snapshot.bin")),
);

/** The committed snapshot, decoded afresh. */
export function fixtureSnapshot(): Snapshot {
  return decodeSnapshot(fixture)!;
}

/** The mock's settings record at start, with `patch` merged in. */
export async function mockSettings(patch: Partial<Settings> = {}): Promise<Settings> {
  const mock = mockBackend();
  const record = await mock.invoke<Settings>("settings_get");
  mock.dispose();
  return { ...record, ...patch };
}
