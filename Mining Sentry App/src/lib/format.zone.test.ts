import { decodeSnapshot } from "../backend/decode";
import { mockBackend } from "../backend/mock";
import { clockText, sinceText } from "./format";

// The times of the snapshots are instants, shown on the clock of the machine's zone: here
// Santiago, three hours behind UTC in December.
const before = process.env.TZ;
process.env.TZ = "America/Santiago";
/** Whether the running process has taken the zone; a system that cannot skips these tests. */
const inZone = new Date(Date.UTC(2026, 11, 24)).getTimezoneOffset() === 180;

afterAll(() => {
  if (before === undefined) delete process.env.TZ;
  else process.env.TZ = before;
});

test.runIf(inZone)("an instant is written on the local clock", () => {
  expect(clockText(Date.UTC(2026, 11, 24, 10, 12, 7))).toBe("07:12:07");
});

test.runIf(inZone)("the day of the total changes at local midnight, not at UTC midnight", () => {
  // 21:30 local, already the 24th in UTC.
  const evening = Date.UTC(2026, 11, 24, 0, 30);
  expect(sinceText(Date.UTC(2026, 11, 23, 10, 12), evening)).toBe("07:12");
  // 00:30 local on the 24th against 23:30 local on the 23rd: one UTC day, two local ones.
  expect(sinceText(Date.UTC(2026, 11, 24, 2, 30), Date.UTC(2026, 11, 24, 3, 30))).toBe("23 Dec 23:30");
});

test.runIf(inZone)("the mock stamps instants, as the engine does", async () => {
  const mock = mockBackend();
  const snap = decodeSnapshot((await mock.snapshot(0))!)!;
  mock.dispose();
  const now = Date.now();
  for (const ms of [snap.wall_ms, snap.totals.since_wall_ms, snap.events_recent[0].t_ms]) {
    expect(Math.abs(now - ms)).toBeLessThan(60_000);
  }
  expect(snap.belt.total.caption).toBe(`TOTAL  since ${sinceText(snap.totals.since_wall_ms, snap.wall_ms)}`);
});
