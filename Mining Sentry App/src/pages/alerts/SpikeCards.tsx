// The spike monitor: how many zones the outlier filter finds too high or standing alone, where
// on each sensor they happen, how far they stick out, the heights measured and how many per
// second. Every text, tone and count comes from the engine's `spike_data`.

import type { SpikeBins, SpikeData, SpikeTile } from "../../backend/types";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { ChartBlock } from "../../components/ChartBlock";
import { Figure } from "../../components/Figure";
import { sentenceCase } from "../../lib/format";
import { themeColour } from "../../lib/theme";
import { usePending } from "../../lib/usePending";
import { usePolled } from "../../lib/usePolled";
import { Heatmap } from "../../panels/spike/Heatmap";
import { Histogram } from "../../panels/spike/Histogram";
import { RateChart } from "../../panels/spike/RateChart";
import { runAndTell } from "../../shell/actions";
import { useApp } from "../../state/store";

/** The figures before the first answer, as the viewer opens. */
const EMPTY_TILES: SpikeTile[] = [
  ["ZONES CHECKED", ""],
  ["TOO HIGH", "above MAX HEIGHT"],
  ["LONE SPIKES", "above all neighbours"],
  ["CONFIRMED REAL", "lone, but repeated"],
  ["OUTLIER SHARE", "% of zones"],
  ["RIGHT NOW", "outliers / s, last 5 s"],
].map(([name, hint]) => ({ name, value: "0", hint, tone: "ink" }));
/** What a reset says when done, as the viewer's note. */
const RESET_TEXT = "counters reset";

/** The x axis of a histogram: from the first bin's start to the last bin's end. */
function binsRange({ x }: SpikeBins): [number, number] {
  const half = x.length > 1 ? (x[1] - x[0]) / 2 : 10;
  return [(x[0] ?? half) - half, (x[x.length - 1] ?? half) + half];
}

function SpikeActions() {
  const [pending, run] = usePending<"reset" | "export">();
  return (
    <>
      <Button disabled={pending.has("reset")} onClick={() => void run("reset", () => runAndTell("spike_reset", "ok", RESET_TEXT))}>
        Reset counters
      </Button>
      <Button disabled={pending.has("export")} onClick={() => void run("export", () => runAndTell("export_spike_csv", "ok"))}>
        Export CSV
      </Button>
    </>
  );
}

/** Four cards of the Alerts page: the figures take one column, the others the whole width. */
export function SpikeCards() {
  const data = usePolled<SpikeData>("spike_data");
  // The colours of the limit lines follow the theme.
  useApp((s) => s.resolvedTheme);
  return (
    <>
      <Card id="spike-tiles" page="alerts" title="Spike monitor" actions={<SpikeActions />} bodyClassName="overflow-auto">
        <p className="whitespace-pre-wrap text-xs text-muted">{data?.subtitle ?? ""}</p>
        <div className="grid flex-1 grid-cols-3 content-evenly gap-4">
          {(data?.tiles ?? EMPTY_TILES).map(({ name, value, hint, tone }) => (
            <Figure key={name} compact caption={sentenceCase(name)} value={value} tone={tone}>
              <p title={hint} className="min-h-4 truncate whitespace-pre text-xs text-muted">{hint}</p>
            </Figure>
          ))}
        </div>
      </Card>
      <Card
        id="spike-maps"
        page="alerts"
        title="Where they happen"
        subtitle="outliers per zone, looking down (like From above)"
        className="col-span-full"
      >
        <div className="flex min-h-0 flex-1 gap-4">
          {data?.heatmaps.map((map) => <Heatmap key={map.sensor} map={map} vmax={data.vmax} />)}
        </div>
      </Card>
      <Card id="spike-hist" page="alerts" title="Histograms" subtitle="zones per 20 mm (log)" className="col-span-full">
        <div className="flex min-h-0 flex-1 gap-4">
          <ChartBlock title="How far zones stick out" sub="height above their highest neighbour">
            {data && (
              <Histogram
                label="HOW FAR ZONES STICK OUT chart"
                bins={data.excess}
                range={binsRange(data.excess)}
                xLabel="mm above highest neighbour"
                line={data.excess_line}
                colour={themeColour("warn")}
                side="left"
              />
            )}
          </ChartBlock>
          <ChartBlock title="Measured heights" sub="every zone above the deadband">
            {data && (
              <Histogram
                label="MEASURED HEIGHTS chart"
                bins={data.heights}
                range={data.heights_range}
                xLabel="object height (mm)"
                line={data.heights_line}
                colour={themeColour("bad")}
                side="right"
              />
            )}
          </ChartBlock>
        </div>
      </Card>
      <Card id="spike-rate" page="alerts" title="Outliers per second" subtitle="last 2 minutes" className="col-span-full">
        {data && <RateChart history={data.history} />}
      </Card>
    </>
  );
}
