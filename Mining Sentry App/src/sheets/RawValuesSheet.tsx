// The distances every sensor measures, zone by zone and side by side: the newest frame or the mean of the last ones.

import { Waiting } from "../components/Waiting";
import { RawViewControls } from "../pages/sensors/RawViewControls";
import { SensorZones } from "../pages/sensors/SensorZones";
import { SENSOR_FILL } from "../panels/sensors";
import { Sheet } from "../shell/Sheet";
import { useApp } from "../state/store";

const WIDTH = 720;
/** What the sheet's edge and padding leave of its width, and the gap between two maps (px). */
const ROOM = WIDTH - 34;
const GAP = 8;
/** A map's side: small enough to stand beside the others, large enough for the distances in its cells (px). */
const MAP_MIN = 160;
const MAP_MAX = 400;

/** The side of each of `n` maps; up to four stand on one row. */
export function mapSize(n: number): number {
  return Math.min(Math.max(Math.floor((ROOM - (n - 1) * GAP) / n), MAP_MIN), MAP_MAX);
}

export function RawValuesSheet() {
  return (
    <Sheet id="raw" title="Raw values" width={WIDTH}>
      <RawValues />
    </Sheet>
  );
}

function RawValues() {
  const snap = useApp((s) => s.snapshot);
  const settings = useApp((s) => s.settings);
  if (!snap || !settings) return <Waiting />;
  return (
    <div className="flex flex-col gap-4 p-2">
      <RawViewControls settings={settings} />
      <div className="flex flex-wrap" style={{ gap: GAP }}>
        {snap.sensors.map((_, k) => (
          <figure key={k} aria-label={`S${k + 1}`} className="m-0 flex flex-col gap-1">
            <figcaption className="flex items-center gap-2 text-xs">
              <span aria-hidden="true" className={`size-2.5 rounded-sm ${SENSOR_FILL[k % SENSOR_FILL.length]}`} />
              <span className="font-semibold">{`S${k + 1}`}</span>
              <span className="ml-auto text-muted">{`distance, ${snap.unit}`}</span>
            </figcaption>
            <SensorZones snap={snap} k={k} raw size={mapSize(snap.n)} />
          </figure>
        ))}
      </div>
    </div>
  );
}
