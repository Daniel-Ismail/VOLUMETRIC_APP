// The sheets of the tare: one sensor's tare zone by zone, to be edited, and the whole log.

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../components/Button";
import { FIELD_CLASS, parseNumber } from "../../components/NumberField";
import { Waiting } from "../../components/Waiting";
import { themeColour } from "../../lib/theme";
import { fmtIn, fromDisplayLength, type Unit } from "../../lib/units";
import { TareGrid } from "../../panels/tare/TareGrid";
import { Sheet } from "../../shell/Sheet";
import { useApp } from "../../state/store";
import { ConsoleLines } from "./ConsoleLines";
import { useTareCommands } from "./useTareCommands";

const SUBTITLE = "average distance to the EMPTY belt, per zone  ·  height = tare − distance";
/** A zone's tare lies within these distances (mm). */
const ZONE_MIN_MM = 10;
const ZONE_MAX_MM = 10000;
const NONE: string[] = [];

/** A zone picked for editing (row by row) and the resolution it was picked at. */
interface Pick {
  zone: number;
  res: number;
}

/** The tare of sensor `k` (0-based), zone by zone. */
export function TareSheet({ k }: { k: number }) {
  return (
    <Sheet id={`tare-${k + 1}`} title={`Tare · Sensor ${k + 1}`}>
      <TareEditor k={k} />
    </Sheet>
  );
}

function TareEditor({ k }: { k: number }) {
  const snap = useApp((s) => s.snapshot);
  const settings = useApp((s) => s.settings);
  const theme = useApp((s) => s.resolvedTheme);
  const panel = useMemo(() => themeColour("surface"), [theme]);
  const [pick, setPick] = useState<Pick | null>(null);
  const [zoneText, setZoneText] = useState("");
  const { busy, sending, lines, show, run, clear } = useTareCommands();

  const res = snap?.res ?? 0;
  const rr = res * res;
  const zone = pick?.res === res ? pick.zone : null;
  const unit = (settings?.units ?? snap?.unit ?? "mm") as Unit;
  const own = (name: string) => (snap?.arrays[name] as Float32Array | undefined)?.subarray(k * rr, (k + 1) * rr) ?? null;
  const tare = snap?.tare.exists ? own("tare_dist") : null;
  const current = zone === null ? Number.NaN : (tare?.[zone] ?? Number.NaN);
  const currentText = Number.isFinite(current) ? fmtIn(current, unit) : "";
  // The text of the tare in force, for an edit that is answered after a re-render.
  const latest = useRef(currentText);
  latest.current = currentText;
  useEffect(() => setZoneText(currentText), [currentText, zone]);

  if (!snap) return <Waiting />;
  const test = snap.tare.test;

  /** ENTER in the zone box: that zone's tare in the display unit; empty sets it back to the belt height. */
  function commitZone() {
    if (sending.current) return;
    if (zone === null) {
      setZoneText("");
      return;
    }
    const txt = zoneText.trim();
    if (txt === currentText) return;
    let mm: number | null = null;
    if (txt !== "") {
      const v = parseNumber(txt);
      if (v === null || Number.isNaN(v)) {
        show(`! '${txt}' is not a distance (${fmtIn(ZONE_MIN_MM, unit)}..${fmtIn(ZONE_MAX_MM, unit)} ${unit})`);
        setZoneText(currentText);
        return;
      }
      mm = fromDisplayLength(v, unit);
    }
    void run("tare_edit", { sensor: k, zone, mm }).then(() => setZoneText(latest.current));
  }

  /** The running means during a test, else the tare (all unset while picking without one). */
  function gridValues(): Float32Array | null {
    if (test) {
      const means = test.running_means_in_arrays ? own("tare_live") : null;
      return means?.some(Number.isFinite) ? means : null;
    }
    return tare ?? (zone === null ? null : new Float32Array(rr).fill(Number.NaN));
  }

  const noTare =
    `no tare for ${res}×${res}\nevery zone uses the belt height\n(${fmtIn(snap.h_mm, unit)} ${unit})\n\n` +
    "START TARE with the belt EMPTY";
  const [title, right] = snap.tare.per_sensor[k] ?? [`S${k + 1}`, ""];
  return (
    <div className="flex h-full flex-col gap-2 p-2">
      <p className="whitespace-pre-wrap text-xs text-muted">{SUBTITLE}</p>
      <div className="flex flex-col gap-1">
        <span className="whitespace-pre text-xs font-semibold tracking-wide text-muted">
          EDIT ONE ZONE  ·  click a cell, type, ENTER
        </span>
        <div className="flex items-center gap-1">
          <Button className="w-24" title="clear the selection" onClick={() => setPick(null)}>
            {zone === null ? "no zone" : `S${k + 1}  R${Math.floor(zone / res) + 1} C${(zone % res) + 1}`}
          </Button>
          <input
            type="text"
            inputMode="decimal"
            aria-label="zone distance"
            value={zoneText}
            onChange={(e) => setZoneText(e.target.value)}
            onBlur={commitZone}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitZone();
              if (e.key === "Escape") setZoneText(currentText);
            }}
            className={`${FIELD_CLASS} w-20`}
          />
          <Button disabled={busy} onClick={() => void run("tare_undo")}>Undo</Button>
          <Button disabled={busy} onClick={clear}>Clear</Button>
        </div>
      </div>
      <div className="grid min-h-72 flex-1">
        <TareGrid
          k={k + 1}
          title={title}
          right={right}
          res={res}
          values={gridValues()}
          message={test ? `waiting for ${res}×${res} frames…` : noTare}
          selected={zone}
          unit={unit}
          panel={panel}
          onPick={(z) => setPick({ zone: z, res })}
        />
      </div>
      <ConsoleLines label="tare log" lines={lines} className="h-24 shrink-0 text-xs" />
    </div>
  );
}

/** Every line of the tare log. */
export function TareLogSheet() {
  return (
    <Sheet id="tare-log" title="Tare log">
      <TareLog />
    </Sheet>
  );
}

function TareLog() {
  const lines = useApp((s) => s.snapshot?.tare.log ?? NONE);
  return <ConsoleLines label="tare log" lines={lines} className="h-full text-sm" />;
}
