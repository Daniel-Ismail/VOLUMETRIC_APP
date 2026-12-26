// The parts of a tare editor, over `useTareEditor`: the box of the picked zone and a sensor's grid.

import { useEffect, useMemo, useRef, type KeyboardEvent } from "react";
import type { Snapshot } from "../../backend/types";
import { Button } from "../../components/Button";
import { FIELD_CLASS } from "../../components/NumberField";
import { themeColour } from "../../lib/theme";
import { fmtIn } from "../../lib/units";
import { TareGrid } from "../../panels/tare/TareGrid";
import { useApp } from "../../state/store";
import type { TareEditorState } from "./useTareEditor";

export const TARE_SUBTITLE = "average distance to the EMPTY belt, per zone  ·  height = tare − distance";

export interface ZoneBoxProps {
  editor: TareEditorState;
  /** Leaving the box sends its text too. */
  commitOnBlur?: boolean;
  /** Each pick moves the focus into the box, its text selected. */
  focusOnPick?: boolean;
}

/** The picked zone's name, which drops the pick, and its distance, which ENTER sends. */
export function ZoneBox({ editor, commitOnBlur = false, focusOnPick = false }: ZoneBoxProps) {
  const box = useRef<HTMLInputElement>(null);
  const { pick } = editor;
  useEffect(() => {
    if (!focusOnPick || !pick) return;
    box.current?.focus();
    box.current?.select();
  }, [focusOnPick, pick]);

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === "Enter") editor.commit();
    if (e.key === "Escape") editor.resetText();
  }
  return (
    <>
      <Button className="w-24" title="clear the selection" onClick={editor.dropPick}>
        {editor.pickedName ?? "no zone"}
      </Button>
      <input
        ref={box}
        type="text"
        inputMode="decimal"
        aria-label="zone distance"
        value={editor.text}
        onChange={(e) => editor.setText(e.target.value)}
        onBlur={commitOnBlur ? editor.commit : undefined}
        onKeyDown={onKeyDown}
        className={`${FIELD_CLASS} w-20`}
      />
    </>
  );
}

/** The tare of sensor `k` (0-based); a clicked zone is picked. */
export function SensorTareGrid({ editor, snap, k, cellWidth }: {
  editor: TareEditorState;
  snap: Snapshot;
  k: number;
  cellWidth?: number;
}) {
  const theme = useApp((s) => s.resolvedTheme);
  const panel = useMemo(() => themeColour("surface"), [theme]);
  const { res, unit } = editor;
  const [title, right] = snap.tare.per_sensor[k] ?? [`S${k + 1}`, ""];
  const noTare =
    `no tare for ${res}×${res}\nevery zone uses the belt height\n(${fmtIn(snap.h_mm, unit)} ${unit})\n\n` +
    "Take tare with the belt EMPTY";
  return (
    <TareGrid
      k={k + 1}
      title={title}
      right={right}
      res={res}
      values={editor.valuesOf(k)}
      message={snap.tare.test ? `waiting for ${res}×${res} frames…` : noTare}
      selected={editor.zoneOf(k)}
      unit={unit}
      panel={panel}
      cellWidth={cellWidth}
      onPick={(zone) => editor.pickZone(k, zone)}
    />
  );
}
