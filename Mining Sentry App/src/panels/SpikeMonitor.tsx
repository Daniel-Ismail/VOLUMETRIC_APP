// SPIKE MONITOR: how many zones the outlier filter finds too high or standing alone, where on
// each sensor they happen, how many per second, how far they stick out and the heights
// measured. Every text, tone and count comes from the engine's `spike_data`; the panel only
// draws them.

import { useEffect, useState } from "react";
import { backend } from "../backend";
import type { SpikeBins, SpikeData, SpikeTile, Tone } from "../backend/types";
import { Button } from "../components/Button";
import { Section } from "../components/Section";
import { Tile } from "../components/Tile";
import { SIGNAL_COLOURS } from "../lib/theme";
import { useApp } from "../state/store";
import { Heatmap } from "./spike/Heatmap";
import { Histogram } from "./spike/Histogram";
import { RateChart } from "./spike/RateChart";

export { spikeColor } from "./spike/cmap";

/** The tiles before the first figures arrive, as the viewer opens. */
const EMPTY_TILES: SpikeTile[] = [
  ["ZONES CHECKED", ""],
  ["TOO HIGH", "above MAX HEIGHT"],
  ["LONE SPIKES", "above all neighbours"],
  ["CONFIRMED REAL", "lone, but repeated"],
  ["OUTLIER SHARE", "% of zones"],
  ["RIGHT NOW", "outliers / s, last 5 s"],
].map(([name, hint]) => ({ name, value: "0", hint, tone: "ink" }));
/** The figures are asked for once a second while the panel is open. */
const POLL_MS = 1000;
/** How long a reply and a failure stay (ms). */
const REPLY_MS = 5000;
const ERROR_MS = 6000;
/** What RESET COUNTERS says when done, as the viewer's note. */
const RESET_TEXT = "counters reset";

type Command = "spike_reset" | "export_spike_csv";

function toast(text: string, tone: Tone, ms: number) {
  useApp.getState().pushToast(text, tone, ms);
}

/** The name of a written file without its folders. */
function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** The x axis of a histogram: from the first bin's start to the last bin's end. */
function binsRange({ x }: SpikeBins): [number, number] {
  const half = x.length > 1 ? (x[1] - x[0]) / 2 : 10;
  return [(x[0] ?? half) - half, (x[x.length - 1] ?? half) + half];
}

export function SpikeMonitor() {
  const [data, setData] = useState<SpikeData | null>(null);
  const [pending, setPending] = useState<ReadonlySet<Command>>(new Set());

  useEffect(() => {
    let live = true;
    let asking = false;
    function ask() {
      if (asking) return;
      asking = true;
      backend()
        .invoke<SpikeData>("spike_data")
        .then((d) => {
          if (live) setData(d);
        })
        // A failed poll keeps the figures shown; the next one asks again.
        .catch(() => {})
        .finally(() => {
          asking = false;
        });
    }
    ask();
    const id = setInterval(ask, POLL_MS);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, []);

  /**
   * Runs a button's command; the button stays disabled until it answers. RESET COUNTERS says
   * so, SAVE CSV toasts the file it wrote, a failure is toasted; the next refresh shows the
   * engine's note in the subtitle.
   */
  async function run(cmd: Command) {
    setPending((p) => new Set(p).add(cmd));
    try {
      const reply = await backend().invoke<string | null>(cmd);
      toast(cmd === "export_spike_csv" ? baseName(String(reply)) : RESET_TEXT, "ok", REPLY_MS);
    } catch (err) {
      toast(String(err), "bad", ERROR_MS);
    } finally {
      setPending((p) => {
        const next = new Set(p);
        next.delete(cmd);
        return next;
      });
    }
  }

  const tiles = data?.tiles ?? EMPTY_TILES;

  return (
    <div className="flex h-full min-h-[520px] min-w-[880px] flex-col gap-2 p-2">
      <header className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <h2 className="shrink-0 text-lg font-bold leading-7 tracking-wide text-brand [-webkit-text-stroke:0.6px_var(--color-console)] [paint-order:stroke_fill]">
            SPIKE MONITOR
          </h2>
          <div className="flex gap-2">
            {(
              [
                ["spike_reset", "RESET COUNTERS"],
                ["export_spike_csv", "SAVE CSV"],
              ] as const
            ).map(([cmd, text]) => (
              <Button key={cmd} disabled={pending.has(cmd)} onClick={() => void run(cmd)}>
                {text}
              </Button>
            ))}
          </div>
        </div>
        <p className="overflow-hidden whitespace-pre border-b border-line pb-1 text-xs text-muted">
          {data?.subtitle ?? ""}
        </p>
      </header>

      <div className="grid grid-cols-6 gap-2">
        {tiles.map(({ name, value, hint, tone }) => (
          <Tile key={name} caption={name} value={value} unit="" tone={tone} sub={hint} sub_tone="muted" className="overflow-hidden" />
        ))}
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-[minmax(0,1.3fr)_minmax(0,1fr)] gap-2">
        <Section title="WHERE THEY HAPPEN" sub="outliers per zone, looking down (like TOP VIEW)">
          <div className="flex min-h-0 flex-1 gap-2">
            {data?.heatmaps.map((map) => <Heatmap key={map.sensor} map={map} vmax={data.vmax} />)}
          </div>
        </Section>
        <Section title="OUTLIERS PER SECOND" sub="last 2 minutes">
          {data && <RateChart history={data.history} />}
        </Section>
        <Section title="HOW FAR ZONES STICK OUT" sub="height above their highest neighbour (log)">
          {data && (
            <Histogram
              label="HOW FAR ZONES STICK OUT chart"
              bins={data.excess}
              range={binsRange(data.excess)}
              xLabel="mm above highest neighbour"
              line={data.excess_line}
              colour={SIGNAL_COLOURS.warn}
              side="left"
            />
          )}
        </Section>
        <Section title="MEASURED HEIGHTS" sub="every zone above the deadband (log)">
          {data && (
            <Histogram
              label="MEASURED HEIGHTS chart"
              bins={data.heights}
              range={data.heights_range}
              xLabel="object height (mm)"
              line={data.heights_line}
              colour={SIGNAL_COLOURS.bad}
              side="right"
            />
          )}
        </Section>
      </div>
    </div>
  );
}
