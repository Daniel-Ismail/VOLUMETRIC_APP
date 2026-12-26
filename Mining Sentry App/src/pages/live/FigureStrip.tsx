// The four figures at the top of the Live page: the volume on the belt, the flow, the belt
// speed in force and the counted total. Texts are the engine's, as published.

import { Settings2 } from "lucide-react";
import type { Snapshot, SpeedHead } from "../../backend/types";
import { Button } from "../../components/Button";
import { Figure } from "../../components/Figure";
import { Menu } from "../../components/Menu";
import { liveTimeText, sinceText, withSeparators } from "../../lib/format";
import { themeColour } from "../../lib/theme";
import { flowLabel, speedLabel, speedText, TBASE, umass, UNITS, type Unit } from "../../lib/units";
import { warningOf } from "../../panels/sensors";
import { useApp } from "../../state/store";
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

/** The direction the load moves in, as its sign; nothing while none is known ("—"). */
function Direction({ text }: { text: string }) {
  const word = text.substring(1).trim();
  if (!word) return null;
  return <span role="img" aria-label={word} title={word} className="ml-2">{text.charAt(0)}</span>;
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
  return (
    <Figure
      caption="Flow"
      qualifier={used_mms > 0 ? "last 3 s" : no_speed_text.split("·")[0].trim()}
      value={snap.kpis.texts.flow}
      unit={flowLabel(unit, snap.tbase)}
      spark={scaled(snap.arrays.spark_flow, TBASE[snap.tbase] / UNITS[unit].vol[1])}
      sparkColour={colour}
      warning={warningOf(snap.warnings.active, ["no-speed"])}
    />
  );
}

function BeltSpeed({ snap }: { snap: Snapshot }) {
  const unit = snap.unit as Unit;
  const { mode, used_mms, direction } = snap.speed;
  return (
    <Figure
      caption="Belt speed"
      qualifier={SOURCES[mode]}
      value={withSeparators(speedText(used_mms, unit, snap.tbase)) || "—"}
      unit={
        <>
          {speedLabel(unit, snap.tbase)}
          <Direction text={direction} />
        </>
      }
      warning={snap.belt.differs ? { text: `measured ${snap.belt.spd_text}  ·  DIFFERS`, tone: "bad" } : null}
      action={
        <Menu label="Speed settings" icon={<Settings2 size={16} strokeWidth={1.7} aria-hidden="true" />}>
          <SpeedControls />
        </Menu>
      }
    />
  );
}

function Total({ snap }: { snap: Snapshot }) {
  const unit = snap.unit as Unit;
  const { total } = snap.belt;
  const { total_mm3, live_s, since_wall_ms } = snap.totals;
  const mass = umass(total_mm3, snap.density_kgm3, unit);
  const { peak, mean, occupied } = snap.kpis.texts;
  return (
    <Figure
      caption={`Total since ${sinceText(since_wall_ms, snap.wall_ms)}`}
      qualifier={liveTimeText(live_s)}
      value={total.value}
      unit={mass ? `${total.unit} · ${mass} ${UNITS[unit].mass[0]}` : total.unit}
      action={<Button onClick={() => useApp.getState().confirm(RESET_TOTAL)}>Reset</Button>}
    >
      <p className="text-sm text-muted short:text-xs">
        <Named name="Peak" text={`${peak} ${unit}`} /> · <Named name="Mean" text={`${mean} ${unit}`} /> ·{" "}
        <Named name="Occupied" text={`${occupied} %`} />
      </p>
    </Figure>
  );
}

/** A small figure after its name, kept on one line. */
function Named({ name, text }: { name: string; text: string }) {
  return (
    <span className="whitespace-nowrap">
      {name} <span className="font-semibold text-ink">{text}</span>
    </span>
  );
}

export function FigureStrip() {
  const snap = useApp((s) => s.snapshot);
  // The trends' colour is read again when the theme changes.
  useApp((s) => s.resolvedTheme);
  const colour = themeColour("accent");
  return (
    <div className="grid grid-cols-4 gap-4">
      {snap ? (
        <>
          <Volume snap={snap} colour={colour} />
          <Flow snap={snap} colour={colour} />
          <BeltSpeed snap={snap} />
          <Total snap={snap} />
        </>
      ) : (
        ["Volume on the belt", "Flow", "Belt speed", "Total"].map((c) => <Figure key={c} caption={c} value="—" />)
      )}
    </div>
  );
}
