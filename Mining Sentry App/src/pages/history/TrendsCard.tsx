// The flow, the load centre and the measured belt speed over the last ten minutes.

import type { DashboardData } from "../../backend/types";
import { Card } from "../../components/Card";
import { ChartBlock } from "../../components/ChartBlock";
import { finiteMax } from "../../lib/fit";
import { themeColour } from "../../lib/theme";
import { Trend } from "../../panels/dashboard/Trend";
import { sensorColor } from "../../panels/sensors";
import { useApp } from "../../state/store";

export function TrendsCard({ trends: tr, className = "" }: { trends?: DashboardData["trends"]; className?: string }) {
  // The colours of the lines and their levels follow the theme.
  const theme = useApp((s) => s.resolvedTheme);
  const zero = { value: 0, colour: themeColour("line") };
  return (
    <Card id="trends" page="history" title="Trends" subtitle="last 10 minutes" className={className}>
      <div className="flex min-h-0 flex-1 gap-4">
        <ChartBlock title="Flow">
          {tr && (
            <Trend label="FLOW trend" x={tr.minutes} y={tr.flow} colour={themeColour("accent")} lo={0} hi={finiteMax(tr.flow)} />
          )}
        </ChartBlock>
        <ChartBlock title="Load centre" sub="dashed = limit">
          {tr && <CentreTrend tr={tr} zero={zero} colour={sensorColor(0, theme)} />}
        </ChartBlock>
        <ChartBlock title="Measured belt speed" sub="dashed = the set or board speed">
          {tr && (
            <Trend
              label="MEASURED BELT SPEED trend"
              x={tr.minutes}
              y={tr.speed}
              colour={themeColour("ok")}
              // Below zero for a belt running backwards.
              lo={Math.min(0, -finiteMax(tr.speed.map((v) => (v === null ? null : -v))))}
              hi={Math.max(finiteMax(tr.speed), tr.vset)}
              levels={[zero, ...(tr.vset > 0 ? [{ value: tr.vset, colour: themeColour("muted"), dashed: true }] : [])]}
            />
          )}
        </ChartBlock>
      </div>
    </Card>
  );
}

/** The load centre about the set centre; its axis shows at least 1.25 × the limit. */
function CentreTrend({ tr, zero, colour }: {
  tr: DashboardData["trends"];
  zero: { value: number; colour: string };
  colour: string;
}) {
  const top = Math.max(finiteMax(tr.offset.map((v) => (v === null ? null : Math.abs(v)))), tr.lim * 1.25);
  const limit = { colour: themeColour("bad"), dashed: true };
  return (
    <Trend
      label="LOAD CENTRE trend"
      x={tr.minutes}
      y={tr.offset}
      colour={colour}
      lo={-top}
      hi={top}
      sym
      levels={[zero, { value: tr.lim, ...limit }, { value: -tr.lim, ...limit }]}
    />
  );
}
