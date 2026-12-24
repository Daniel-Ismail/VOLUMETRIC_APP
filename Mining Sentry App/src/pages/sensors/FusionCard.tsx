// Fusion in the overlaps: how the sensors' weights run across the belt, and what each sensor and
// each pair measures beside the fused surface.

import { Card } from "../../components/Card";
import { Waiting } from "../../components/Waiting";
import { UNITS, type Unit } from "../../lib/units";
import { sensorColor } from "../../panels/sensors";
import { useApp } from "../../state/store";
import { fusionRows } from "./fusionRows";
import { WeightsDiagram } from "./WeightsDiagram";

const EXPLAINED =
  "Where two sensors see the same spot, the nearer one decides: weights run from 1 at a neighbour's edge " +
  "to 0 at the sensor's own edge, so nothing is counted twice.";

export function FusionCard({ className = "" }: { className?: string }) {
  const snap = useApp((s) => s.snapshot);
  const theme = useApp((s) => s.resolvedTheme);
  return (
    <Card id="fusion" page="sensors" title="Fusion in the overlaps" className={`py-2 ${className}`} bodyClassName="overflow-auto">
      {snap ? (
        <>
          <WeightsDiagram
            n={snap.n}
            half_mm={snap.half_mm}
            spacing_mm={snap.spacing_mm}
            colours={Array.from({ length: snap.n }, (_, s) => sensorColor(s, theme))}
            aside={snap.aside}
          />
          <p className="text-sm text-ink-2">{EXPLAINED}</p>
          <table className="w-full table-fixed text-sm">
            <thead>
              <tr className="h-7 border-b border-line text-right text-xs text-muted [&>th]:px-2 [&>th]:font-semibold">
                <th scope="col" className="text-left">This frame</th>
                <th scope="col">{`Volume (${UNITS[snap.unit as Unit].vol[0]})`}</th>
                <th scope="col">{`Peak (${snap.unit})`}</th>
                <th scope="col">Share</th>
              </tr>
            </thead>
            <tbody>
              {fusionRows(snap).map((r) => (
                <tr
                  key={r.name}
                  className="h-7 border-b border-line-soft text-right last:border-0 last:font-semibold [&>*]:px-2"
                >
                  <th scope="row" className="text-left font-semibold">{r.name}</th>
                  <td className="num">{r.volume}</td>
                  <td className="num">{r.peak}</td>
                  <td className="num">{r.share}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : (
        <Waiting />
      )}
    </Card>
  );
}
