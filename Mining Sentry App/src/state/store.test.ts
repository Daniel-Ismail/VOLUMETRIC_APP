import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeSnapshot } from "../backend/decode";
import { encodeSnapshot } from "../backend/encode";
import type { Backend, SnapshotHead, Warning } from "../backend/types";
import { startPolling, useApp } from "./store";

const fixture = new Uint8Array(
  readFileSync(join(__dirname, "..", "backend", "__fixtures__", "snapshot.bin")),
);

/** The fixture again with sequence number `seq` and the warnings `active`. */
function frame(seq: number, active: Warning[]): Uint8Array {
  const s = decodeSnapshot(fixture)!;
  const { arrays, ...rest } = s;
  const list = Object.entries(arrays);
  const head: SnapshotHead = {
    ...rest,
    seq,
    warnings: { ...rest.warnings, active },
    arrays: list.map(([name, a]) => ({
      name,
      kind: a instanceof Float32Array ? 1 : 2,
      count: a.length,
    })),
  };
  return encodeSnapshot(head, list);
}

/** The 16-byte reply "nothing new since `seq`". */
function empty(seq: number): Uint8Array {
  const out = new Uint8Array(16);
  out.set([0x4d, 0x53, 0x4e, 0x50], 0);
  new DataView(out.buffer).setBigUint64(8, BigInt(seq), true);
  return out;
}

test("polling fills the store and toasts a new warning", async () => {
  const noData = (text: string): Warning => ({ key: "no-data:1", text, tone: "bad" });
  const noSpeed: Warning = {
    key: "no-speed",
    text: "BELT SPEED NOT SET  ·  nothing is counted",
    tone: "muted",
  };
  const frames = [
    frame(1, []),
    frame(2, [noData("S1 ● NO DATA 2s")]),
    frame(3, [noData("S1 ● NO DATA 3s")]),
    frame(4, [noData("S1 ● NO DATA 4s"), noSpeed]),
  ];
  const asked: number[] = [];
  const fake: Backend = {
    async snapshot(since) {
      asked.push(Number(since));
      return frames.shift() ?? empty(Number(since));
    },
    async invoke<T>(): Promise<T> {
      return null as T;
    },
    listen() {
      return () => {};
    },
  };
  const stop = startPolling(fake);
  try {
    await vi.waitFor(() => expect(useApp.getState().snapshot?.seq).toBe(4), {
      timeout: 5000,
    });
    await vi.waitFor(() => expect(asked.length).toBeGreaterThan(5), { timeout: 5000 });
  } finally {
    stop();
  }
  const { toasts, snapshot } = useApp.getState();
  expect(snapshot?.seq).toBe(4);
  // The same key with a new text is the same warning: no second toast.
  expect(toasts.map((t) => [t.text, t.tone])).toEqual([
    ["S1 ● NO DATA 2s", "bad"],
    ["BELT SPEED NOT SET  ·  nothing is counted", "warn"],
  ]);
  expect([asked[0], asked[1], asked[2], asked[3], asked[4]]).toEqual([0, 1, 2, 3, 4]);
  expect(asked.at(-1)).toBe(4);
});

test("toasts and panels are managed by their actions", () => {
  const app = useApp.getState();
  const id = app.pushToast("saved", "ok", 3000);
  expect(useApp.getState().toasts.some((t) => t.id === id)).toBe(true);
  useApp.getState().dismissToast(id);
  expect(useApp.getState().toasts.some((t) => t.id === id)).toBe(false);

  useApp.getState().openPanel("dashboard");
  useApp.getState().openPanel("dashboard");
  expect(useApp.getState().openPanels).toEqual(["dashboard"]);
  useApp.getState().togglePanel("dashboard");
  expect(useApp.getState().openPanels).toEqual([]);
  useApp.getState().togglePanel("export");
  useApp.getState().closePanel("export");
  expect(useApp.getState().openPanels).toEqual([]);

  const before = useApp.getState().resetViewRequested;
  useApp.getState().requestResetView();
  expect(useApp.getState().resetViewRequested).toBe(before + 1);

  useApp.getState().setRange(10, 500);
  expect(useApp.getState().range).toEqual([10, 500]);
});
