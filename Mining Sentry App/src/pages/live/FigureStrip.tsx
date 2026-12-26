// The five figures at the top of the Live page: the volume on the belt, the flow, the belt
// speed in force, the height of the load and the counted total. Texts are the engine's, as published.

import { Settings2 } from "lucide-react";
import type { Snapshot, SpeedHead } from "../../backend/types";
import { Button } from "../../components/Button";
import { Figure } from "../../components/Figure";
import { Menu } from "../../components/Menu";
import { liveTimeText, sinceText, withSeparators } from "../../lib/format";
import { themeColour } from "../../lib/theme";
import { flowLabel, speedLabel, speedText, TBASE, umass, umassRate, UNITS, type Unit } from "../../lib/units";
import { warningOf } from "../../panels/sensors";
import { useHeightScale } from "../../panels/TopView";
import { useApp } from "../../state/store";
import { peakColour } from "./peakColour";
import { RESET_TOTAL } from "./resetTotal";
import { SpeedControls } from "./SpeedControls";

/** Where the belt speed in force comes from. */
const SOURCES: Record<SpeedHead["mode"], string> = {
  manual: "typed",
  board: "from the board",
  sensors: "from the sensors",
};

/** The samples of a trend in the display unit; missing ones stay NaN. */
function scaled(values: ArrayLike<number> | undefined, k: number): number[] | null {
  return values ? Array.from(values, (v) => v * k) : null;
}

/** The speed read beside the one in force: the board's own in BOARD, else the one the sensors measure. */
function readSpeed({ speed, belt, unit, tbase }: Snapshot): string | null {
  // The spread is that of the selected source; a typed speed has none.
  if (speed.mode === "board") {
    if (speed.live === null) return null;
    const board = withSeparators(speedText(speed.live[0], unit as Unit, tbase)) || "0";
    return `board ${board} ${belt.var_text}`.trimEnd();
  }
  // While it differs, the warning says the measured speed.
  if (speed.meas_mms === null || belt.differs) return null;
  return `measured ${belt.spd_text} ${speed.mode === "sensors" ? belt.var_text : ""}`.trimEnd();
}

/** The direction the load moves in and the speed read; null while neither is known. */
function movement(snap: Snapshot): string | null {
  const { direction } = snap.speed;
  return [direction === "—" ? null : direction, readSpeed(snap)].filter(Boolean).join(" · ") || null;
}

function Volume({ snap, colour }: { snap: Snapshot; colour: string }) {
  const [name, per] = UNITS[snap.unit as Unit].vol;
  return (
    <Figure
      caption="Volume on the belt"
      qualifier="now"
      value={snap.kpis.texts.volume}
      unit={name}
      spark={scaled(snap.arrays.spark_load, 1 / per)}
      sparkColour={colour}
    />
  );
}

function Flow({ snap, colour }: { snap: Snapshot; colour: string }) {
  const unit = snap.unit as Unit;
  const { used_mms, no_speed_text } = snap.speed;
  // Without a belt speed there is no flow to weigh.
  const mass = used_mms > 0 ? umassRate(snap.kpis.flow_mm3s, snap.density_kgm3, unit, snap.tbase) : "";
  return (
    <Figure
      caption="Flow"
      qualifier={used_mms > 0 ? "last 3 s" : no_speed_text.split("·")[0].trim()}
      value={snap.kpis.texts.flow}
      unit={flowLabel(unit, snap.tbase)}
      sub={mass && `${mass} ${UNITS[unit].mass[0]}/${snap.tbase}`}
      spark={scaled(snap.arrays.spark_flow, TBASE[snap.tbase] / UNITS[unit].vol[1])}
      sparkColour={colour}
      warning={warningOf(snap.warnings.active, ["no-speed"])}
    />
  );
}

function BeltSpeed({ snap }: { snap: Snapshot }) {
  const unit = snap.unit as Unit;
  const { mode, used_mms } = snap.speed;
  return (
    <Figure
      caption="Belt speed"
      qualifier={SOURCES[mode]}
      value={withSeparators(speedText(used_mms, unit, snap.tbase)) || "—"}
      unit={speedLabel(unit, snap.tbase)}
      sub={movement(snap)}
      warning={snap.belt.differs ? { text: `measured ${snap.belt.spd_text}  ·  DIFFERS`, tone: "bad" } : null}
      action={
        <Menu label="Speed settings" icon={<Settings2 size={16} strokeWidth={1.7} aria-hidden="true" />}>
          <SpeedControls />
        </Menu>
      }
    />
  );
}

/** One of the heights: its name, the figure and its unit on a line. */
function HeightLine({ name, value, unit, colour }: { name: string; value: string; unit: string; colour?: string }) {
  return (
    <div className="flex h-6 items-baseline gap-1 leading-6 short:h-4.5 short:leading-4.5">
      <dt className="mr-auto text-sm text-muted">{name}</dt>
      <dd className="whitespace-nowrap text-sm text-muted">
        <span className="num text-md font-semibold text-ink" style={{ color: colour }}>{value}</span> {unit}
      </dd>
    </div>
  );
}

function Height({ snap }: { snap: Snapshot }) {
  const { palette, range: [lo, hi], theme } = useHeightScale();
  const { peak_mm, texts } = snap.kpis;
  return (
    <Figure caption="Height" qualifier="now">
      <dl>
        <HeightLine name="Peak" value={texts.peak} unit={snap.unit} colour={peakColour(palette, peak_mm, lo, hi, theme)} />
        <HeightLine name="Mean" value={texts.mean} unit={snap.unit} />
        <HeightLine name="Occupied" value={texts.occupied} unit="%" />
      </dl>
    </Figure>
  );
}

function Total({ snap }: { snap: Snapshot }) {
  const unit = snap.unit as Unit;
  const { total } = snap.belt;
  const { total_mm3, live_s, since_wall_ms } = snap.totals;
  const mass = umass(total_mm3, snap.density_kgm3, unit);
  const live = liveTimeText(live_s);
  return (
    <Figure
      caption={`Total since ${sinceText(since_wall_ms, snap.wall_ms)}`}
      value={total.value}
      unit={total.unit}
      sub={mass ? `${mass} ${UNITS[unit].mass[0]} · ${live}` : live}
      action={
        <Button variant="quiet" className="text-accent!" onClick={() => useApp.getState().confirm(RESET_TOTAL)}>
          Reset
        </Button>
      }
    />
  );
}

export function FigureStrip() {
  const snap = useApp((s) => s.snapshot);
  // The trends' colour is read again when the theme changes.
  useApp((s) => s.resolvedTheme);
  const colour = themeColour("accent");
  return (
    <div className="grid grid-cols-5 gap-4">
      {snap ? (
        <>
          <Volume snap={snap} colour={colour} />
          <Flow snap={snap} colour={colour} />
          <BeltSpeed snap={snap} />
          <Height snap={snap} />
          <Total snap={snap} />
        </>
      ) : (
        ["Volume on the belt", "Flow", "Belt speed", "Height", "Total"].map((c) => <Figure key={c} caption={c} value="—" />)
      )}
    </div>
  );
}
