// BELT DASHBOARD: the volume per minute, hour or day, the seven key figures, the flow, load
// centre and speed over the last 10 minutes, the belt tracking gauge and the status. Every
// text, tone and number comes from the engine's `dashboard_data`; the panel only draws them.

import { useEffect, useState, type ReactNode } from "react";
import { backend } from "../backend";
import type { DashboardData, DashboardTile, Tone } from "../backend/types";
import { Button } from "../components/Button";
import { Tile } from "../components/Tile";
import { TONE_TEXT } from "../components/tone";
import { finiteMax } from "../lib/fit";
import { SIGNAL_COLOURS, themeColour } from "../lib/theme";
import { openPanel } from "../shell/panels";
import { useApp } from "../state/store";
import { Gauge } from "./dashboard/Gauge";
import { Trend } from "./dashboard/Trend";
import { VolumeChart } from "./dashboard/VolumeChart";
import { SENSOR_COLORS } from "./sensors";

type Range = DashboardData["range"];

const RANGES: readonly (readonly [Range, string])[] = [
  ["hour", "HOUR"],
  ["day", "DAY"],
  ["week", "WEEK"],
  ["month", "MONTH"],
];
const TILE_NAMES = ["FLOW NOW", "THIS HOUR", "TODAY", "TOTAL", "BELT SPEED", "DIRECTION", "LOAD CENTRE"];
/** The tiles before the first figures arrive. */
const EMPTY_TILES: DashboardTile[] = TILE_NAMES.map((name) => ({
  name,
  value: "—",
  unit: "",
  tone: "ink",
  sub: "",
  sub_tone: "muted",
}));
/** The figures are asked for once a second while the panel is open. */
const POLL_MS = 1000;
/** How long a reply and a failure stay (ms). */
const REPLY_MS = 5000;
const ERROR_MS = 6000;

type Command = "reset_total" | "set_centre" | "export_volume_csv";

function toast(text: string, tone: Tone, ms: number) {
  useApp.getState().pushToast(text, tone, ms);
}

/** A chart's title with its subtitle to the right (under it when there is no room), spaces kept. */
function Heading({ title, sub }: { title: string; sub?: string }) {
  return (
    <h3 className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs">
      <span className="shrink-0 font-bold tracking-wide text-ink">{title}</span>
      {sub && <span className="overflow-hidden whitespace-pre text-muted">{sub}</span>}
    </h3>
  );
}

/** A titled block of the dashboard. */
function Section({ title, sub, aside, children, className = "" }: {
  title: string;
  sub?: string;
  aside?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={title} className={`flex min-h-0 min-w-0 flex-col gap-1 ${className}`}>
      <Heading title={title} sub={sub} />
      {children}
      {aside && <span className="self-end text-xs text-muted">{aside}</span>}
    </section>
  );
}

function Status({ status }: { status: DashboardData["status"] | undefined }) {
  return (
    <Section title="STATUS">
      <div className="flex flex-col gap-1 rounded-md border border-line bg-raised p-2 text-xs">
        {status && (
          <>
            <p className={`overflow-hidden whitespace-pre font-bold ${TONE_TEXT[status.state[1]]}`}>{status.state[0]}</p>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 leading-4">
              {status.rows.map(([key, text]) => (
                <div key={key} className="contents">
                  <dt className="font-bold text-muted">{key}</dt>
                  <dd className="overflow-hidden whitespace-pre text-ink">{text}</dd>
                </div>
              ))}
            </dl>
          </>
        )}
      </div>
    </Section>
  );
}

export function Dashboard() {
  const [range, setRange] = useState<Range>("day");
  const [data, setData] = useState<DashboardData | null>(null);
  const [pending, setPending] = useState<ReadonlySet<Command>>(new Set());
  // Colours of the trends' levels follow the theme.
  useApp((s) => s.resolvedTheme);

  useEffect(() => {
    let live = true;
    let asking = false;
    function ask() {
      if (asking) return;
      asking = true;
      backend()
        .invoke<DashboardData>("dashboard_data", { range })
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
  }, [range]);

  /**
   * Runs a button's command; the button stays disabled until it answers. RESET TOTAL and SET
   * CENTRE show their message in the footer (the engine flashes it); SAVE CSV toasts the file
   * it wrote. A failure is toasted.
   */
  async function run(cmd: Command) {
    setPending((p) => new Set(p).add(cmd));
    try {
      const reply = await backend().invoke<string>(cmd);
      if (cmd === "export_volume_csv") toast(reply, "ok", REPLY_MS);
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
  const tr = data?.trends;
  const lineColour = themeColour("line");
  // The load-centre axis shows at least 1.25 × the limit; the speed axis goes below zero for
  // a belt running backwards.
  const offsetTop = tr ? Math.max(finiteMax(tr.offset.map((v) => (v === null ? null : Math.abs(v)))), tr.lim * 1.25) : 0;
  const speedLow = tr ? Math.min(0, -finiteMax(tr.speed.map((v) => (v === null ? null : -v)))) : 0;

  return (
    <div className="flex h-full min-h-[520px] min-w-[960px] flex-col gap-2 p-2">
      <header className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <h2 className="shrink-0 text-lg font-bold leading-7 tracking-wide text-brand [-webkit-text-stroke:0.6px_var(--color-console)] [paint-order:stroke_fill]">
            BELT DASHBOARD
          </h2>
          <div className="flex flex-wrap justify-end gap-2">
            {RANGES.map(([key, text]) => (
              <Button
                key={key}
                variant={key === range ? "primary" : "normal"}
                aria-pressed={key === range}
                onClick={() => setRange(key)}
              >
                {text}
              </Button>
            ))}
            <Button onClick={() => openPanel("export")}>EXPORT</Button>
            {(
              [
                ["reset_total", "RESET TOTAL"],
                ["set_centre", "SET CENTRE"],
                ["export_volume_csv", "SAVE CSV"],
              ] as const
            ).map(([cmd, text]) => (
              <Button key={cmd} disabled={pending.has(cmd)} onClick={() => void run(cmd)}>
                {text}
              </Button>
            ))}
          </div>
        </div>
        <p className="overflow-hidden whitespace-pre text-xs text-muted">{data?.subtitle ?? ""}</p>
      </header>

      <div className="grid grid-cols-7 gap-2">
        {tiles.map(({ name, ...tile }) => (
          <Tile key={name} caption={name} {...tile} className="overflow-hidden" />
        ))}
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] gap-2">
        <div className="min-h-0">{data && <VolumeChart data={data} />}</div>

        <div className="row-span-2 flex min-h-0 flex-col gap-2">
          <Section title="FLOW" sub="last 10 minutes" className="flex-1">
            {tr && (
              <Trend label="FLOW trend" x={tr.minutes} y={tr.flow} colour={SIGNAL_COLOURS.accent} lo={0} hi={finiteMax(tr.flow)} />
            )}
          </Section>
          <Section title="BELT TRACKING" sub="now: ● centre, band = swing, dashed = limit" aside="last 10 minutes" className="flex-[1.4]">
            {data && <Gauge gauge={data.gauge} />}
            {tr && (
              <Trend
                label="LOAD CENTRE trend"
                x={tr.minutes}
                y={tr.offset}
                colour={SENSOR_COLORS[0]}
                lo={-offsetTop}
                hi={offsetTop}
                sym
                levels={[
                  { value: 0, colour: lineColour },
                  { value: tr.lim, colour: SIGNAL_COLOURS.bad, dashed: true },
                  { value: -tr.lim, colour: SIGNAL_COLOURS.bad, dashed: true },
                ]}
              />
            )}
          </Section>
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
          <Section title="MEASURED BELT SPEED" sub="last 10 minutes  ·  dashed = the set or board speed">
            {tr && (
              <Trend
                label="MEASURED BELT SPEED trend"
                x={tr.minutes}
                y={tr.speed}
                colour={SIGNAL_COLOURS.ok}
                lo={speedLow}
                hi={Math.max(finiteMax(tr.speed), tr.vset)}
                xLabel
                levels={[
                  { value: 0, colour: lineColour },
                  ...(tr.vset > 0 ? [{ value: tr.vset, colour: themeColour("muted"), dashed: true }] : []),
                ]}
              />
            )}
          </Section>
          <Status status={data?.status} />
        </div>
      </div>
    </div>
  );
}
