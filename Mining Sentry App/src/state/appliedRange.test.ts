import type { Snapshot } from "../backend/types";
import { fixtureSnapshot, mockSettings } from "../panels/testing";
import { followAppliedRange } from "./appliedRange";
import { useApp } from "./store";

let now = 0;
let stop: () => void = () => {};

/** Publishes the fixture with the given range, peak and belt height at time `t` (s). */
function publish(range: Snapshot["range"], peak: number, t: number, h = 800) {
  now = t;
  const snap = fixtureSnapshot();
  useApp.setState({ snapshot: { ...snap, h_mm: h, range, kpis: { ...snap.kpis, peak_mm: peak } } });
}

beforeEach(async () => {
  useApp.setState({ snapshot: null, range: [0, 800] });
  useApp.getState().setSettings(await mockSettings({ units: "mm" }));
  stop = followAppliedRange(() => now);
});

afterEach(() => stop());

test("the applied range is the typed range, else the belt height, always above FROM", () => {
  publish({ lo_mm: 50, hi_mm: 600, auto: false }, 0, 0);
  expect(useApp.getState().range).toEqual([50, 600]);
  publish({ lo_mm: 50, hi_mm: null, auto: false }, 0, 0.1, 900);
  expect(useApp.getState().range).toEqual([50, 900]);
  publish({ lo_mm: 50, hi_mm: 20, auto: false }, 0, 0.2);
  expect(useApp.getState().range).toEqual([50, 51]);
});

test("in AUTO the top follows the peak and a new settings record leaves it alone", async () => {
  // AUTO starts from the top in force (800 mm) and leaves it for one below 60 % of it.
  publish({ lo_mm: 0, hi_mm: null, auto: true }, 400, 0);
  expect(useApp.getState().range).toEqual([0, 800]);
  publish({ lo_mm: 0, hi_mm: null, auto: true }, 200, 3.5);
  expect(useApp.getState().range).toEqual([0, 250]);
  publish({ lo_mm: 0, hi_mm: null, auto: true }, 900, 4);
  expect(useApp.getState().range).toEqual([0, 1000]);

  useApp.getState().setSettings(await mockSettings({ units: "mm", range_auto: true }));
  expect(useApp.getState().range).toEqual([0, 1000]);
});

test("the range is written only when it changes", () => {
  publish({ lo_mm: 0, hi_mm: 600, auto: false }, 0, 0);
  const before = useApp.getState().range;
  publish({ lo_mm: 0, hi_mm: 600, auto: false }, 0, 0.1);
  expect(useApp.getState().range).toBe(before);
});

test("AUTO keeps its top and its memory when the picture is rebuilt", () => {
  publish({ lo_mm: 0, hi_mm: null, auto: true }, 900, 0);
  expect(useApp.getState().range).toEqual([0, 1000]);
  // A new belt height 0.5 s later: the 900 mm peak is still remembered, the top stays.
  publish({ lo_mm: 0, hi_mm: null, auto: true }, 100, 0.5, 1000);
  expect(useApp.getState().range).toEqual([0, 1000]);
});
