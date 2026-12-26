// One sensor: its state, the map of its zones, its figures, and what can be done with it.

import { useState } from "react";
import { backend } from "../../backend";
import type { Settings, Snapshot } from "../../backend/types";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { Chip } from "../../components/Chip";
import { Waiting } from "../../components/Waiting";
import { fmtFixed } from "../../lib/format";
import { ulen, UNITS, uvol, type Unit } from "../../lib/units";
import { usePending } from "../../lib/usePending";
import { sendSettings } from "../../panels/sendSettings";
import { SENSOR_FILL, sensorStatus, sensorWarning } from "../../panels/sensors";
import { ERROR_MS, TOAST_MS } from "../../shell/actions";
import { useApp } from "../../state/store";
import { shareText } from "./fusionRows";
import { SamplesField } from "./SamplesField";
import { SensorZones } from "./SensorZones";

type RawView = Settings["raw_view"];

/** The map's side on the page, with decimals written in 8×8 cells, and on the card that fills the page (px). */
const MAP_PX = 160;
const MAP_DECIMALS_PX = 216;
const MAP_MAXIMISED_PX = 400;

/** What the raw view shows, in the viewer's words. */
function viewTitle(view: RawView, unit: Unit): string {
  return view === "avg"
    ? `mean of the last N frames per zone, 0 and > MAX HEIGHT left out (${unit})`
    : `newest frame from the serial port, unfiltered distances (${unit})`;
}

/** The six figures of sensor `k` (0-based): caption and value. */
function figures(snap: Snapshot, k: number): [caption: string, value: string][] {
  const s = snap.sensors[k];
  const unit = snap.unit as Unit;
  return [
    ["Rate", s.age_s === null ? "no data" : `${fmtFixed(s.rate_hz, 1)} Hz`],
    ["Peak", `${ulen(s.peak_mm, unit)} ${unit}`],
    ["Volume", `${uvol(s.vol_mm3, unit)} ${UNITS[unit].vol[0]}`],
    ["Weight in fusion", shareText(s.share_pct, snap.aside[k])],
    ["Blocked zones", s.blocked === 0 ? "none" : `${s.blocked} · ${fmtFixed(s.blocked_s, 0)} s`],
    ["Tare", snap.tare.exists ? (snap.tare.per_sensor[k]?.[1] ?? "none") : "none"],
  ];
}

/** RAW or AVG, and how many frames AVG takes: the same for every sensor. */
function RawControls({ snap, k, settings }: { snap: Snapshot; k: number; settings: Settings }) {
  const [pending, run] = usePending<"view">();
  const { raw_view: view, avg_samples: samples } = settings;
  const avg = view === "avg";

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        pressed={avg}
        title={viewTitle(view, snap.unit as Unit)}
        disabled={pending.has("view")}
        onClick={() => void run("view", () => sendSettings({ raw_view: avg ? "raw" : "avg" }))}
      >
        {avg ? "VIEW:  AVG" : "VIEW:  RAW"}
      </Button>
      <span aria-hidden="true" className="text-xs font-semibold tracking-wide text-muted">SAMPLES</span>
      <SamplesField aria-label="SAMPLES" samples={samples} className="w-16" />
      <span className="text-xs text-muted">{`distances in ${snap.unit}`}</span>
      {avg && (
        <span className="text-xs text-muted">{`average of ${snap.avg_used[k] ?? 0}/${samples} frames`}</span>
      )}
    </div>
  );
}

/** The card of sensor `k` (0-based). */
export function SensorCard({ k, className = "" }: { k: number; className?: string }) {
  const id = `sensor-${k + 1}`;
  const snap = useApp((s) => s.snapshot);
  const settings = useApp((s) => s.settings);
  const maximised = useApp((s) => s.maximised.sensors === id);
  const [raw, setRaw] = useState(false);
  const [pending, run] = usePending<"aside">();
  const sensor = snap?.sensors[k];
  const aside = snap?.aside[k] ?? false;
  const active = snap?.warnings.active ?? [];
  const decimals = raw && snap !== null && snap.res > 4 && UNITS[snap.unit as Unit].dec > 0;
  const mapPx = maximised ? MAP_MAXIMISED_PX : decimals ? MAP_DECIMALS_PX : MAP_PX;
  const status = sensor && sensorStatus(active, snap.aside, k + 1, sensor.age_s !== null);

  async function setAside(on: boolean) {
    const toast = useApp.getState().pushToast;
    try {
      toast(await backend().invoke<string>("sensor_set_aside", { sensor: k, on }), "ok", TOAST_MS);
    } catch (err) {
      toast(String(err), "bad", ERROR_MS);
    }
  }

  return (
    <Card
      id={id}
      page="sensors"
      mark={<span aria-hidden="true" className={`size-2.5 shrink-0 rounded-sm ${SENSOR_FILL[k % SENSOR_FILL.length]}`} />}
      title={`Sensor ${k + 1}`}
      subtitle={sensor?.pos_text}
      actions={status && <Chip text={status.text} tone={status.tone} />}
      warning={aside ? null : sensorWarning(active, k + 1)}
      className={className}
      bodyClassName="overflow-auto"
    >
      {snap && sensor ? (
        <>
          <div className="flex flex-wrap gap-3">
            <SensorZones snap={snap} k={k} raw={raw} size={mapPx} />
            <div className="grid min-w-40 flex-1 grid-cols-[minmax(0,4fr)_minmax(0,5fr)] content-start gap-x-2 gap-y-3">
              {figures(snap, k).map(([caption, value]) => (
                <div key={caption} role="group" aria-label={caption} className="min-w-0">
                  <div className="text-xs text-muted">{caption}</div>
                  <div className="num text-md font-semibold">{value}</div>
                </div>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button pressed={raw} onClick={() => setRaw(!raw)}>Raw values</Button>
            <Button onClick={() => useApp.getState().openSheet(`tare-${k + 1}`)}>Edit tare</Button>
            <Button disabled={pending.has("aside")} onClick={() => void run("aside", () => setAside(!aside))}>
              {aside ? "Use" : "Set aside"}
            </Button>
          </div>
          {raw && settings && <RawControls snap={snap} k={k} settings={settings} />}
        </>
      ) : (
        <Waiting />
      )}
    </Card>
  );
}
