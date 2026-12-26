// Editing the tare zone by zone, for the sheet of one sensor and the sheet of all: the picked
// zone, the text typed for it, and what each sensor's grid shows.

import { useEffect, useRef, useState } from "react";
import { parseNumber } from "../../components/NumberField";
import { fmtIn, fromDisplayLength, type Unit } from "../../lib/units";
import { useApp } from "../../state/store";
import type { useTareCommands } from "./useTareCommands";

/** A zone's tare lies within these distances (mm). */
const ZONE_MIN_MM = 10;
const ZONE_MAX_MM = 10000;

/** A zone picked for editing: its sensor (0-based), its place (row by row) and the resolution it was picked at. */
interface Pick {
  sensor: number;
  zone: number;
  res: number;
}

export function useTareEditor({ sending, show, run }: ReturnType<typeof useTareCommands>) {
  const snap = useApp((s) => s.snapshot);
  const settings = useApp((s) => s.settings);
  const [picked, setPicked] = useState<Pick | null>(null);
  const [text, setText] = useState("");

  const res = snap?.res ?? 0;
  const rr = res * res;
  const pick = picked && picked.res === res && picked.sensor < (snap?.n ?? 0) ? picked : null;
  const unit = (settings?.units ?? snap?.unit ?? "mm") as Unit;
  const test = snap?.tare.test ?? null;

  function own(name: string, k: number): Float32Array | null {
    return (snap?.arrays[name] as Float32Array | undefined)?.subarray(k * rr, (k + 1) * rr) ?? null;
  }
  const tareOf = (k: number) => (snap?.tare.exists ? own("tare_dist", k) : null);

  /** The tare in force of a zone as its box shows it, empty when not set. */
  function textOf(sensor: number, zone: number): string {
    const mm = tareOf(sensor)?.[zone] ?? Number.NaN;
    return Number.isFinite(mm) ? fmtIn(mm, unit) : "";
  }
  const currentText = pick ? textOf(pick.sensor, pick.zone) : "";
  // The text of the tare in force, for an edit that is answered after a re-render.
  const latest = useRef(currentText);
  latest.current = currentText;
  useEffect(() => setText(currentText), [currentText, pick?.sensor, pick?.zone]);

  function pickZone(sensor: number, zone: number) {
    // With the pick itself, so that the box holds the text by the time it is selected.
    if (pick?.sensor !== sensor || pick.zone !== zone) setText(textOf(sensor, zone));
    setPicked({ sensor, zone, res });
  }

  /** Sends the picked zone's tare, typed in the display unit; empty sets it back to the belt height. */
  function commit() {
    if (sending.current) return;
    if (pick === null) {
      setText("");
      return;
    }
    const txt = text.trim();
    if (txt === currentText) return;
    let mm: number | null = null;
    if (txt !== "") {
      const v = parseNumber(txt);
      if (v === null || Number.isNaN(v)) {
        show(`! '${txt}' is not a distance (${fmtIn(ZONE_MIN_MM, unit)}..${fmtIn(ZONE_MAX_MM, unit)} ${unit})`);
        setText(currentText);
        return;
      }
      mm = fromDisplayLength(v, unit);
    }
    void run("tare_edit", { sensor: pick.sensor, zone: pick.zone, mm }).then(() => setText(latest.current));
  }

  /** The picked zone of sensor `k`, or null. */
  const zoneOf = (k: number) => (pick?.sensor === k ? pick.zone : null);

  /** What sensor `k` shows: the running means during a test, else the tare (all unset while picking without one). */
  function valuesOf(k: number): Float32Array | null {
    if (test) {
      const means = test.running_means_in_arrays ? own("tare_live", k) : null;
      return means?.some(Number.isFinite) ? means : null;
    }
    return tareOf(k) ?? (zoneOf(k) === null ? null : new Float32Array(rr).fill(Number.NaN));
  }

  return {
    res,
    unit,
    /** The picked zone, a new object with each pick, or null. */
    pick,
    /** The picked zone as "S1  R1 C6", or null. */
    pickedName: pick && `S${pick.sensor + 1}  R${Math.floor(pick.zone / res) + 1} C${(pick.zone % res) + 1}`,
    pickZone,
    dropPick: () => setPicked(null),
    text,
    setText,
    resetText: () => setText(currentText),
    commit,
    zoneOf,
    valuesOf,
  };
}

export type TareEditorState = ReturnType<typeof useTareEditor>;
