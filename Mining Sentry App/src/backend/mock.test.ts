import { decodeSnapshot } from "./decode";
import { mockBackend } from "./mock";
import type { Settings, SettingsReply, Snapshot, SpikeData } from "./types";

const made: { dispose(): void }[] = [];

/** A mock that is disposed of after the test. */
function mock() {
  const b = mockBackend();
  made.push(b);
  return b;
}

afterEach(() => {
  for (const b of made.splice(0)) b.dispose();
});
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("the mock publishes increasing seq and a box on the belt", async () => {
  const b = mock();
  const first = await b.snapshot(0);
  expect(first).not.toBeNull();
  const a = decodeSnapshot(first!);
  expect(a).not.toBeNull();
  await wait(100);
  const second = await b.snapshot(a!.seq);
  expect(second).not.toBeNull();
  const c = decodeSnapshot(second!);
  expect(c).not.toBeNull();
  expect(c!.seq).toBeGreaterThan(a!.seq);
  expect(c!.kpis.peak_mm).toBeGreaterThan(50);
  expect(c!.arrays.surface.length).toBe(c!.nx * c!.ny);
  expect(c!.fresh).toBe(true);
  expect(c!.speed.mode).toBe("manual");
  expect(c!.speed.used_mms).toBe(260);
  expect(c!.belt.differs).toBe(false);
  expect(c!.warnings.active).toEqual([]);
});

test("the mock answers nothing new with the empty frame", async () => {
  const b = mock();
  const s = decodeSnapshot((await b.snapshot(0))!);
  const again = await b.snapshot(s!.seq + 1000);
  expect(again).not.toBeNull();
  expect(again!.length).toBe(16);
  expect(decodeSnapshot(again!)).toBeNull();
});

test("settings_set checks the site name, the daily reset, the total's start and the palette", async () => {
  const b = mock();
  const start = await b.invoke<Settings>("settings_get");
  expect(start).toMatchObject({
    theme: "system", palette: "AUTO", site_name: "", total_since: null, daily_reset: null, daily_reset_since: null,
    settings_version: 2,
  });
  const set = (patch: Record<string, unknown>) => b.invoke<SettingsReply>("settings_set", { patch });

  const taken = await set({ site_name: `  ${"n".repeat(70)}`, daily_reset: "23:59", palette: "BLUE" });
  expect(taken.rejected).toEqual([]);
  expect(taken.settings).toMatchObject({ site_name: "n".repeat(64), daily_reset: "23:59", palette: "BLUE" });
  // The moment the time was chosen is kept by the backend itself.
  expect(taken.settings.daily_reset_since).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/);
  const own = await set({ daily_reset_since: "2020-01-01T00:00:00" });
  expect(own.rejected).toEqual(["daily_reset_since"]);
  expect(own.settings.daily_reset_since).toBe(taken.settings.daily_reset_since);
  expect((await set({ daily_reset: null })).settings.daily_reset).toBeNull();

  const refused = await set({
    site_name: 5, daily_reset: "24:00", total_since: "2026-12-23T10:00:00", settings_version: 3, palette: "GREEN",
  });
  expect(refused.rejected).toEqual(["site_name", "daily_reset", "total_since", "settings_version", "palette"]);
  expect(refused.settings).toMatchObject({ total_since: null, settings_version: 2, palette: "BLUE" });
});

test("settings_set returns rejected keys", async () => {
  const b = mock();
  const heard: unknown[] = [];
  const stop = b.listen("settings-changed", (payload) => heard.push(payload));
  const reply = await b.invoke<SettingsReply>("settings_set", {
    patch: { units: "furlong", palette: "CLASSIC" },
  });
  expect(reply.rejected).toContain("units");
  expect(reply.rejected).not.toContain("palette");
  expect(reply.settings.units).toBe("mm");
  expect(reply.settings.palette).toBe("CLASSIC");
  expect(heard).toHaveLength(1);
  stop();
  const tare = await b.invoke<SettingsReply>("settings_set", { patch: { tare: {} } });
  expect(tare.rejected).toEqual(["tare"]);
  expect(heard).toHaveLength(1);
});

test("dispose stops the scene", async () => {
  const b = mock();
  b.dispose();
  const s = decodeSnapshot((await b.snapshot(0))!)!;
  await wait(150);
  const again = await b.snapshot(s.seq);
  expect(again!.length).toBe(16);
});

/** The newest snapshot of `b`. */
async function latest(b: ReturnType<typeof mockBackend>): Promise<Snapshot> {
  return decodeSnapshot((await b.snapshot(0))!)!;
}

/** The bytes of the surface, for comparing two pictures. */
function surfaceBytes(s: Snapshot): Uint8Array {
  const a = s.arrays.surface;
  return new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
}

test("pause freezes the picture and stops the running state", async () => {
  const b = mock();
  expect((await latest(b)).running).toBe(true);
  await b.invoke("pause", { on: true });
  await wait(100);
  const a = await latest(b);
  await wait(100);
  const c = await latest(b);
  expect(c.seq).toBeGreaterThan(a.seq);
  expect(a.running).toBe(false);
  expect(c.running).toBe(false);
  expect(c.paused).toBe(true);
  expect(c.run_pill).toEqual(["○  PAUSED", "warn"]);
  expect(surfaceBytes(c)).toEqual(surfaceBytes(a));
  expect(c.totals.total_mm3).toBe(a.totals.total_mm3);

  await b.invoke("pause", { on: false });
  await wait(100);
  const d = await latest(b);
  await wait(100);
  const e = await latest(b);
  expect(e.running).toBe(true);
  expect(surfaceBytes(e)).not.toEqual(surfaceBytes(d));
});

test("no speed in force means not running", async () => {
  const b = mock();
  await b.invoke("settings_set", { patch: { speed: 0 } });
  await wait(100);
  const s = await latest(b);
  expect(s.running).toBe(false);
  expect(s.warnings.active.map((w) => w.key)).toContain("no-speed");
});

test("a wandering load is a wander warning", async () => {
  const b = mock();
  await b.invoke("settings_set", { patch: { track_max: 5 } });
  await wait(100);
  const s = await latest(b);
  expect(s.track.state).toBe("wander");
  expect(s.warnings.track).toBe(s.track.text);
  expect(s.warnings.active).toContainEqual({ key: "wander", text: s.track.text, tone: "bad", since_ms: expect.any(Number) });
  expect(s.warnings.footer).toEqual([s.track.text, "bad"]);
});

test("commands save the settings and flash the footer as the engine does", async () => {
  const b = mock();
  const heard: Settings[] = [];
  b.listen("settings-changed", (p) => heard.push(p as Settings));
  const text = await b.invoke<string>("set_centre");
  expect(text).toMatch(/^load centre set {2}\(.* mm from the sensor row\)$/);
  expect(heard).toHaveLength(1);
  await wait(100);
  expect((await latest(b)).warnings.footer).toEqual([text, "muted"]);

  await b.invoke("reset_total");
  await wait(100);
  expect((await latest(b)).warnings.footer).toEqual(["total reset", "muted"]);

  await b.invoke("tare_toggle", { on: false });
  await b.invoke("filter_set", { on: false });
  await b.invoke("tare_start", { mode: "f", value: 30 });
  expect(heard).toHaveLength(4);
  expect(heard[3].tare_duration).toEqual([30, "f"]);
  expect(heard[1].tare_on).toBe(false);
});

test("a new speed source flashes its message in the footer as the engine does", async () => {
  const b = mock();
  await b.invoke("settings_set", { patch: { speed_mode: "board" } });
  await wait(100);
  expect((await latest(b)).warnings.footer).toEqual([
    "BOARD: the belt speed follows the board's BELT SPEED line  ·  nothing is counted while none arrives",
    "muted",
  ]);

  await b.invoke("settings_set", { patch: { speed_mode: "sensors" } });
  await wait(100);
  expect((await latest(b)).warnings.footer).toEqual([
    "SENSORS: the belt speed is measured from the movement of the material",
    "muted",
  ]);

  await b.invoke("settings_set", { patch: { speed_mode: "manual", palette: "CLASSIC" } });
  await wait(100);
  expect((await latest(b)).warnings.footer).toEqual([
    "MANUAL: the belt is assumed to run at the typed speed",
    "muted",
  ]);
});

test("a sensor set aside keeps its own figures and leaves the surface", async () => {
  const b = mock();
  await b.invoke("pause", { on: true });
  await wait(100);
  const before = await latest(b);
  expect(await b.invoke("sensor_set_aside", { sensor: 0, on: true })).toBe("S1 set aside");
  await wait(100);
  const s = await latest(b);
  expect(s.aside).toEqual([true, false, false]);
  expect(s.sensors.map((x) => x.aside)).toEqual([true, false, false]);
  expect(s.sensors[0].share_pct).toBe(0);
  expect(s.sensors[1].share_pct + s.sensors[2].share_pct).toBeCloseTo(100, 6);
  expect(s.sensors[0].vol_mm3).toBe(before.sensors[0].vol_mm3);
  expect(s.sensors[0].peak_mm).toBe(before.sensors[0].peak_mm);
  // The ground only it sees is not covered, and the pairs leave it out.
  expect(before.arrays.surface[0]).not.toBeNaN();
  expect(s.arrays.surface[0]).toBeNaN();
  const row = Object.fromEntries(s.kpis.volume_row.map(([name, v]) => [name, v]));
  expect(row["S1+S3"]).toBe(row.S3);
  expect(s.kpis.vol_mm3).toBeLessThan(before.kpis.vol_mm3);

  expect(await b.invoke("sensor_set_aside", { sensor: 0, on: false })).toBe("S1 in use");
  await wait(100);
  expect((await latest(b)).kpis.vol_mm3).toBe(before.kpis.vol_mm3);
  await expect(b.invoke("sensor_set_aside", { sensor: 3, on: true })).rejects.toBe("S4: no such sensor");
});

test("a reset of the spike counters zeroes them", async () => {
  const b = mock();
  await b.invoke("spike_reset");
  const data = await b.invoke<SpikeData>("spike_data");
  const [, high, lone, confirmed] = data.tiles;
  expect([high, lone, confirmed].map((t) => t.value)).toEqual(["0", "0", "0"]);
  expect(data.note).toBe("counters reset");
  expect(data.subtitle.endsWith("  ·  counters reset")).toBe(true);
});

test("a workbook is one file named after its period", async () => {
  const b = mock();
  const path = await b.invoke<string>("export_workbook", { period: "24h" });
  expect(path).toMatch(/^C:\\MiningSentry\\exports\\workbook_last_24h_\d{8}_\d{6}\.xlsx$/);
  await expect(b.invoke("export_workbook", { period: "year" })).rejects.toBe("no such period: year");
});

test("a report is a PDF and a PNG named after their period", async () => {
  const b = mock();
  const paths = await b.invoke<string[]>("export_report", { period: "24h" });
  expect(paths).toHaveLength(2);
  expect(paths[0]).toMatch(/^C:\\MiningSentry\\exports\\report_last_24h_\d{8}_\d{6}\.pdf$/);
  expect(paths[1]).toBe(paths[0].replace(/pdf$/, "png"));
  await expect(b.invoke("export_report", { period: "year" })).rejects.toBe("no such period: year");
});

test("the viewer's files are imported from a path only", async () => {
  const b = mock();
  expect(await b.invoke("import_viewer_settings", { path: "D:\\mining_sentry.json" })).toBe(
    "took 19 settings · tare 8x8",
  );
  expect(await b.invoke("import_viewer_history", { path: "D:\\mining_sentry_volume.csv" })).toBe(
    "added 1440 minutes · 0 already stored · 0 lines skipped",
  );
  await expect(b.invoke("import_viewer_settings", { path: "" })).rejects.toBe("no file given");
  await expect(b.invoke("import_viewer_history", { path: "" })).rejects.toBe("no file given");
});

test("a page window opens the page's own address", async () => {
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  try {
    const b = mock();
    await b.invoke("open_page_window", { page: "history" });
    await b.invoke("open_page_window", { page: "alerts" });
    expect(open.mock.calls).toEqual([
      ["?window=history", "page-history", "width=1100,height=760"],
      ["?window=alerts", "page-alerts", "width=1100,height=760"],
    ]);
    await expect(b.invoke("open_page_window", { page: "live" })).rejects.toBe("no window for the page 'live'");
    expect(open).toHaveBeenCalledTimes(2);
  } finally {
    open.mockRestore();
  }
});
