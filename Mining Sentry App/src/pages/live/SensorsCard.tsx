// One row per sensor: its rate, its blocked zones, the volume it sees and its state; under them
// the volumes of the sensors together.

import { Fragment } from "react";
import type { SensorHead } from "../../backend/types";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { Chip } from "../../components/Chip";
import { fmtFixed } from "../../lib/format";
import { UNITS, uvol, type Unit } from "../../lib/units";
import { SENSOR_FILL, sensorStatus, sensorWarning } from "../../panels/sensors";
import { useApp } from "../../state/store";

function rowText(s: SensorHead, aside: boolean): string {
  if (aside) return "set aside";
  if (s.age_s === null) return "0.0 Hz · no data";
  const zones = s.blocked === 0 ? "all zones clear" : `${s.blocked} ${s.blocked === 1 ? "zone" : "zones"} blocked`;
  return `${fmtFixed(s.rate_hz, 1)} Hz · ${zones}`;
}

export function SensorsCard({ className = "" }: { className?: string }) {
  const snap = useApp((s) => s.snapshot);
  const active = snap?.warnings.active ?? [];
  const unit = (snap?.unit ?? "mm") as Unit;
  const [volume] = UNITS[unit].vol;
  // Those of a single sensor are on the rows.
  const together = snap?.kpis.volume_row.filter(([name]) => name.includes("+")) ?? [];
  return (
    <Card
      id="sensors"
      page="live"
      title="Sensors"
      className={`gap-1! py-1.5! ${className}`}
      bodyClassName="overflow-auto"
      actions={
        <>
          <Button variant="quiet" className="text-accent!" onClick={() => useApp.getState().openSheet("raw")}>
            Raw values
          </Button>
          <Button variant="quiet" className="text-accent!" onClick={() => useApp.getState().openSheet("tare-all")}>
            Tare
          </Button>
          <Button variant="quiet" className="text-accent!" onClick={() => useApp.getState().setPage("sensors")}>
            Details
          </Button>
        </>
      }
    >
      <ul className="divide-y divide-line-soft">
        {snap?.sensors.map((s, i) => {
          const { text, tone } = sensorStatus(active, snap.aside, i + 1, s.age_s !== null);
          return (
            <li key={i} className="flex h-7 items-center gap-2 text-sm short:h-6">
              <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-sm ${SENSOR_FILL[i % SENSOR_FILL.length]}`} />
              <span className="w-6 shrink-0 font-semibold">{`S${i + 1}`}</span>
              <span className="min-w-0 flex-1 truncate text-muted">{rowText(s, snap.aside[i])}</span>
              <span className="shrink-0 whitespace-nowrap">{`${uvol(s.vol_mm3, unit)} ${volume}`}</span>
              <Chip text={text} tone={tone} title={sensorWarning(active, i + 1)?.text} />
            </li>
          );
        })}
      </ul>
      {together.length > 0 && (
        <p className="-mt-1 text-xs leading-4 text-muted short:-mt-2 short:leading-3">
          {together.map(([name, , text], i) => (
            <Fragment key={name}>
              {i > 0 && " · "}
              <span className="whitespace-nowrap">{`${name} ${text} ${volume}`}</span>
            </Fragment>
          ))}
        </p>
      )}
    </Card>
  );
}
