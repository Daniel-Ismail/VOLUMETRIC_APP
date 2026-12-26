// The belt tracking of the From above card: the dashboard's gauge and the line under it, both
// from the tracking in the snapshot head.

import type { DashboardData, Tone, TrackHead } from "../backend/types";
import { ulen, type Unit } from "../lib/units";

/** The tracking as the gauge draws it (mm), with the tones of the dashboard's gauge. */
export function gaugeFromTrack(track: TrackHead): DashboardData["gauge"] {
  const { state, offset_mm: offset, max_mm: lim, text } = track;
  const pp = track.pp_mm ?? 0;
  const bad = state === "wander" || state === "wobble";
  let tone: Tone = "muted";
  if (bad) tone = "bad";
  else if (state === "ok") tone = "ok";
  return {
    offset,
    pp,
    lim,
    reach: Math.max(1.3 * lim, Math.abs(offset ?? 0) + pp / 2) * 1.15,
    state,
    marker_tone: bad ? "bad" : "ok",
    band_tone: state === "wobble" ? "bad" : "accent",
    text,
    tone,
  };
}

/** The swing, when there is one, and the two limits, as lengths in the display unit, named at the end. */
export function trackLimitsText({ pp_mm, max_mm, wobble_mm }: TrackHead, unit: Unit): string {
  const swing = pp_mm === null ? "" : `swing ±${ulen(pp_mm / 2, unit)} · `;
  return `${swing}limits wander ${ulen(max_mm, unit)} · wobble ${ulen(wobble_mm, unit)} ${unit}`;
}
