import { decodeSnapshot } from "./decode";
import { mockBackend } from "./mock";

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
import type { SettingsReply } from "./types";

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
