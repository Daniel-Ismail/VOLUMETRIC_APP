// The Sensors page: a card per sensor, how the overlaps are fused, the outlier filter, the tare
// and the serial console, with the sheets of the tare.

import { useEffect } from "react";
import { useApp } from "../../state/store";
import { PageGrid } from "../PageGrid";
import { ConsoleCard } from "./ConsoleCard";
import { FilterCard } from "./FilterCard";
import { FusionCard } from "./FusionCard";
import { SensorCard } from "./SensorCard";
import { TareCard } from "./TareCard";
import { TareLogSheet, TareSheet } from "./TareSheet";

/** The cards drawn before the first snapshot tells how many sensors there are. */
const SENSORS = 3;

/**
 * The rows: sensors, filter, tare, console. Each takes the room its cards need, and the page
 * scrolls where the window is lower. A sensor is three columns wide, so the rows below divide
 * 2 : 1 for any number of sensors.
 */
const GRID =
  "h-auto! min-h-full grid-cols-[repeat(calc(3*var(--n)),minmax(0,1fr))] " +
  "grid-rows-[max-content_minmax(max-content,auto)_minmax(max-content,auto)_160px]";
/** A maximised card has the page to itself. */
const ONE = "grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]";

export function SensorsPage() {
  const n = useApp((s) => s.snapshot?.n ?? SENSORS);
  const maximised = useApp((s) => s.maximised.sensors !== undefined);

  // The sheets go with the page: one left open would come back with it.
  useEffect(
    () => () => {
      const { sheet, closeSheet } = useApp.getState();
      if (sheet?.startsWith("tare-")) closeSheet();
    },
    [],
  );

  const sensors = Array.from({ length: n }, (_, k) => k);
  return (
    <>
      <PageGrid className={maximised ? ONE : GRID} style={{ "--n": n }}>
        {sensors.map((k) => (
          <SensorCard key={k} k={k} className="col-span-3" />
        ))}
        <FusionCard className="col-[span_calc(2*var(--n))] row-span-2" />
        <FilterCard className="col-[span_var(--n)]" />
        <TareCard className="col-[span_var(--n)]" />
        <ConsoleCard className="col-span-full" />
      </PageGrid>
      {sensors.map((k) => (
        <TareSheet key={k} k={k} />
      ))}
      <TareLogSheet />
    </>
  );
}
