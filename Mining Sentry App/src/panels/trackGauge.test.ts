import type { TrackHead } from "../backend/types";
import { gaugeFromTrack, trackLimitsText } from "./trackGauge";

const head = (patch: Partial<TrackHead>): TrackHead => ({
  state: "ok",
  offset_mm: 12,
  pp_mm: 16,
  ref_mm: 0,
  max_mm: 50,
  wobble_mm: 30,
  text: "+12 mm right",
  ...patch,
});

test("an OK track gives the dashboard gauge's values and tones", () => {
  expect(gaugeFromTrack(head({}))).toEqual({
    offset: 12,
    pp: 16,
    lim: 50,
    reach: expect.closeTo(74.75, 9),
    state: "ok",
    marker_tone: "ok",
    band_tone: "accent",
    text: "+12 mm right",
    tone: "ok",
  });
});

test("no load has no marker, no swing and a muted text", () => {
  expect(gaugeFromTrack(head({ state: "none", offset_mm: null, pp_mm: null, text: "no load" }))).toEqual({
    offset: null,
    pp: 0,
    lim: 50,
    reach: expect.closeTo(74.75, 9),
    state: "none",
    marker_tone: "ok",
    band_tone: "accent",
    text: "no load",
    tone: "muted",
  });
});

test.each([
  ["wander", "BELT WANDER 53 mm left", "accent"],
  ["wobble", "BELT WOBBLE ±187 mm", "bad"],
] as const)("%s is bad, and the reach holds the offset with its swing", (state, text, band) => {
  const gauge = gaugeFromTrack(head({ state, text, offset_mm: -53, pp_mm: 374 }));
  expect(gauge).toMatchObject({ offset: -53, pp: 374, state, text, marker_tone: "bad", band_tone: band, tone: "bad" });
  expect(gauge.reach).toBeCloseTo(276, 9);
});

test("the limits text is written in the display unit", () => {
  const track = head({ pp_mm: 374 });
  expect(trackLimitsText(track, "mm")).toBe("swing ±187 · limits wander 50 · wobble 30 mm");
  expect(trackLimitsText(track, "cm")).toBe("swing ±18.7 · limits wander 5.0 · wobble 3.0 cm");
});

test("without a swing the limits stand alone", () => {
  expect(trackLimitsText(head({ pp_mm: null }), "mm")).toBe("limits wander 50 · wobble 30 mm");
});
