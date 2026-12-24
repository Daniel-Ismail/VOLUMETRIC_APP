// The History page: the volume over the last hour, day, week or month, the key figures, the
// last ten minutes of the belt, its tracking and the status. Every text, tone and number comes
// from the engine's `dashboard_data`; the page only draws them.

import type { DashboardData } from "../../backend/types";
import { Card } from "../../components/Card";
import { usePolled } from "../../lib/usePolled";
import { Gauge } from "../../panels/dashboard/Gauge";
import { VolumeChart } from "../../panels/dashboard/VolumeChart";
import { useApp } from "../../state/store";
import { PageGrid } from "../PageGrid";
import { HistoryToolbar } from "./HistoryToolbar";
import { KeyFigures } from "./KeyFigures";
import { StatusCard } from "./StatusCard";
import { TrendsCard } from "./TrendsCard";

/** The rows: volume, figures, trends, tracking beside status. The page scrolls where the window is lower. */
const GRID =
  "h-auto! flex-1 grid-cols-2 " +
  "grid-rows-[minmax(240px,1.4fr)_max-content_minmax(200px,1fr)_max-content]";
/** A maximised card has the page to itself. */
const ONE = "min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]";

export function HistoryPage() {
  const range = useApp((s) => s.historyRange);
  const maximised = useApp((s) => s.maximised.history !== undefined);
  const data = usePolled<DashboardData>("dashboard_data", { range });
  return (
    <div className={`flex flex-col gap-4 ${maximised ? "h-full" : "min-h-full"}`}>
      <HistoryToolbar subtitle={data?.subtitle} />
      <PageGrid className={maximised ? ONE : GRID}>
        <Card
          id="volume"
          page="history"
          title={data?.chart_title ?? "Volume"}
          subtitle={data?.chart_sub}
          className="col-span-full"
        >
          {data && <VolumeChart data={data} />}
        </Card>
        <KeyFigures tiles={data?.tiles} className="col-span-full" />
        <TrendsCard trends={data?.trends} className="col-span-full" />
        <Card id="gauge" page="history" title="Belt tracking" subtitle="now: ● centre, band = swing, dashed = limit">
          {data && <Gauge gauge={data.gauge} />}
        </Card>
        <StatusCard status={data?.status} />
      </PageGrid>
    </div>
  );
}
