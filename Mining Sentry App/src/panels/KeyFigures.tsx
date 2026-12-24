// KEY FIGURES: the six figures of the belt picture, the volume each sensor combination sees
// and the health of every sensor. Every text is the engine's, as published.

import type { Snapshot, Tile as TileHead } from "../backend/types";
import { Card } from "../components/Card";
import { Tile } from "../components/Tile";
import { TONE_TEXT } from "../components/tone";
import { colorAt, readable, resolvePalette } from "../lib/palette";
import { flowLabel, UNITS, type Unit } from "../lib/units";
import { useApp, type ResolvedTheme } from "../state/store";
import { SENSOR_EDGE, SENSOR_TEXT, sensorWarning } from "./sensors";

/** Heights up to the deadband are not material: the PEAK figure stays in the text colour. */
const DEADBAND_MM = 15;

/** The PEAK colour: the palette at the peak over the applied range, mixed with the ink where it would not read. */
function peakColor(snap: Snapshot, range: [number, number], theme: ResolvedTheme): string | undefined {
  const peak = snap.kpis.peak_mm;
  if (!(peak > DEADBAND_MM)) return undefined;
  const [lo, top] = range;
  const hi = Math.max(top, lo + 1);
  const palette = resolvePalette(snap.palette, theme === "dark");
  const [r, g, b] = readable(colorAt(palette, (peak - lo) / (hi - lo)), theme);
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}

function figure(caption: string, value: string, unit: string): TileHead {
  return { caption, value, unit, tone: "ink", sub: "", sub_tone: "muted" };
}

export function KeyFigures() {
  const snap = useApp((s) => s.snapshot);
  const range = useApp((s) => s.range);
  const theme = useApp((s) => s.resolvedTheme);
  if (!snap) {
    return (
      <div className="flex h-full items-center justify-center text-xs font-semibold tracking-wide text-muted">
        WAITING FOR DATA
      </div>
    );
  }

  const unit = snap.unit as Unit;
  const spec = UNITS[unit];
  const t = snap.kpis.texts;
  const figures = [
    figure("PEAK", t.peak, unit),
    figure("MEAN", t.mean, unit),
    figure("OCCUPIED", t.occupied, "%"),
    figure("VOLUME", t.volume, spec.vol[0]),
    figure("FLOW", t.flow, flowLabel(unit, snap.tbase)),
    figure("PROFILE", t.profile, spec.area[0]),
  ];
  const peak = peakColor(snap, range, theme);

  return (
    <div className="flex min-h-full flex-col gap-2 p-2">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2">
        {figures.map((f, i) => (
          <Tile key={f.caption} {...f} color={i === 0 ? peak : undefined} />
        ))}
      </div>

      <div className="flex items-stretch gap-2 rounded-md border border-line bg-raised p-3">
        <div className="flex shrink-0 flex-col justify-center gap-1 pr-2">
          <span className="text-xs font-semibold tracking-wide text-muted">VOLUME</span>
          <span className="text-xs text-muted">{spec.vol[0]}</span>
        </div>
        <ul aria-label="VOLUME per sensor" className="flex min-w-0 flex-1 divide-x divide-line">
          {snap.kpis.volume_row.map(([name, , text]) => {
            const single = /^S(\d)$/.exec(name);
            // Singles in their sensor's colour (S1..S5 have one), every other column muted.
            const colour = (single && SENSOR_TEXT[Number(single[1]) - 1]) || "text-muted";
            return (
              <li key={name} className="flex min-w-0 flex-1 flex-col items-center gap-1 px-1">
                <span className={`text-xs font-bold ${colour}`}>{name}</span>
                <span className="num text-sm font-semibold text-ink">{text}</span>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(144px,1fr))] gap-2">
        {snap.sensors.map((s, i) => {
          const [text, tone] = s.health;
          return (
            <Card
              key={i}
              title={`S${i + 1}`}
              actions={<span className={`num whitespace-pre font-semibold ${TONE_TEXT[tone]}`}>{text}</span>}
              warning={sensorWarning(snap.warnings.active, i + 1)}
              className={`border-l-4 ${SENSOR_EDGE[i] ?? ""}`}
            />
          );
        })}
      </div>
    </div>
  );
}
