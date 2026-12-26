import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeSnapshot } from "../backend/decode";
import { encodeSnapshot } from "../backend/encode";
import type { Backend, Settings, SnapshotHead, Warning } from "../backend/types";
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
  const noData = (text: string): Warning => ({ key: "no-data:1", text, tone: "bad", since_ms: 0 });
  const noSpeed: Warning = {
    key: "no-speed",
    text: "BELT SPEED NOT SET  ·  nothing is counted",
    tone: "muted",
    since_ms: 0,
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
    async pickFile() {
      return null;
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

test("toasts, the camera reset and the range are managed by their actions", () => {
  const app = useApp.getState();
  const id = app.pushToast("saved", "ok", 3000);
  expect(useApp.getState().toasts.some((t) => t.id === id)).toBe(true);
  useApp.getState().dismissToast(id);
  expect(useApp.getState().toasts.some((t) => t.id === id)).toBe(false);

  const before = useApp.getState().resetViewRequested;
  useApp.getState().requestResetView();
  expect(useApp.getState().resetViewRequested).toBe(before + 1);

  useApp.getState().setRange(10, 500);
  expect(useApp.getState().range).toEqual([10, 500]);
});

/** A whole settings record with the given range and belt height. */
function record(range: [number, number | null], belt_height: number): Settings {
  return {
    units: "mm", palette: "THERMAL", range, range_auto: false, tare_on: true,
    raw_view: "raw", avg_samples: 20, fill_mode: "hold", fill_around: 1,
    tare_duration: [5, "s"], belt_height, spacing: 300, speed: 260, speed_mode: "manual",
    time_base: "h", density: null, track_max: 50, track_wobble: 30, track_ref: 0, tare: {},
    theme: "light", retention_days: 30, site_name: "", total_since: null, daily_reset: null, daily_reset_since: null,
    settings_version: 2,
  };
}

test("settings records leave the applied range alone", () => {
  useApp.setState({ settings: null, range: [0, 800] });
  useApp.getState().patchSettings({ speed: 100 });
  expect(useApp.getState().settings).toBeNull();

  useApp.getState().setSettings(record([10, null], 900));
  expect(useApp.getState().settings?.range).toEqual([10, null]);
  expect(useApp.getState().range).toEqual([0, 800]);
  expect(useApp.getState().theme).toBe("light");

  useApp.getState().setSettings(record([20, 400], 900));
  expect(useApp.getState().range).toEqual([0, 800]);

  useApp.getState().patchSettings({ range: [5, null] });
  expect(useApp.getState().settings?.range).toEqual([5, null]);
  expect(useApp.getState().range).toEqual([0, 800]);
  useApp.getState().patchSettings({ speed: 100 });
  expect(useApp.getState().settings?.speed).toBe(100);
});

test("page and maximised card persist", () => {
  localStorage.clear();
  useApp.getState().setPage("data");
  useApp.getState().setMaximised("live", "view3d");
  const kept = () => JSON.parse(localStorage.getItem("page.v3")!);
  expect(kept()).toMatchObject({ page: "data", maximised: { live: "view3d" } });
  useApp.getState().setMaximised("live", null);
  expect(useApp.getState().maximised).toEqual({});
  expect(kept()).toMatchObject({ page: "data", maximised: {} });
});

test("the store starts on the page kept", async () => {
  localStorage.setItem("page.v3", JSON.stringify({ page: "history", maximised: { live: "topview" }, mesh: false }));
  vi.resetModules();
  const fresh = await import("./store");
  expect(fresh.useApp.getState()).toMatchObject({
    page: "history", maximised: { live: "topview" }, coverage: true, mesh: false,
  });
  localStorage.clear();
});

test("coverage and mesh are on at the first start and are kept when they change", async () => {
  localStorage.clear();
  vi.resetModules();
  const { useApp: fresh } = await import("./store");
  expect(fresh.getState()).toMatchObject({ coverage: true, mesh: true });
  const kept = () => JSON.parse(localStorage.getItem("page.v3")!);
  fresh.getState().setCoverage(false);
  expect(fresh.getState().coverage).toBe(false);
  expect(kept()).toMatchObject({ page: "live", coverage: false, mesh: true });
  fresh.getState().setMesh(false);
  expect(fresh.getState().mesh).toBe(false);
  expect(kept()).toMatchObject({ page: "live", coverage: false, mesh: false });
  localStorage.clear();
});

test("the outcome of an export goes with its sheet", () => {
  const app = useApp.getState();
  const outcome = { lastExport: ["a.csv"], exportError: "report failed: disk full" };
  const none = { lastExport: null, exportError: null };
  expect(app).toMatchObject(none);
  app.openSheet("export");
  useApp.setState(outcome);
  // Asked for again while open: nothing closes.
  app.openSheet("export");
  expect(useApp.getState()).toMatchObject(outcome);
  app.closeSheet();
  expect(useApp.getState()).toMatchObject(none);

  app.openSheet("export");
  useApp.setState(outcome);
  app.openSheet("connection");
  expect(useApp.getState()).toMatchObject(none);
  app.closeSheet();
});

test("one sheet and one dialog are open at a time", () => {
  const app = useApp.getState();
  app.openSheet("export");
  app.openSheet("connection");
  expect(useApp.getState().sheet).toBe("connection");
  app.closeSheet();
  expect(useApp.getState().sheet).toBeNull();

  const spec = { title: "Clear the tare", text: "", action: "Clear", tone: "bad", onConfirm: vi.fn() } as const;
  app.confirm(spec);
  expect(useApp.getState().dialog).toBe(spec);
  app.closeDialog();
  expect(useApp.getState().dialog).toBeNull();
  expect(spec.onConfirm).not.toHaveBeenCalled();
});
