// The dashboard's volume chart: one bar per bucket of the range, the cumulative volume as a
// line on a right axis, both axes fitted to the data with hysteresis.

import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { BarChart, LineChart, type BarSeriesOption, type LineSeriesOption } from "echarts/charts";
import {
  GridComponent,
  LegendComponent,
  TitleComponent,
  TooltipComponent,
  type GridComponentOption,
  type LegendComponentOption,
  type TitleComponentOption,
  type TooltipComponentOption,
} from "echarts/components";
import { CanvasRenderer, SVGRenderer } from "echarts/renderers";
import type { DashboardData } from "../../backend/types";
import { finiteMax, fitRange } from "../../lib/fit";
import { fmtCompact, fmtSig } from "../../lib/format";
import { SIGNAL_COLOURS, themeColour } from "../../lib/theme";
import { useSize } from "../../lib/useSize";
import { useApp } from "../../state/store";

echarts.use([BarChart, LineChart, GridComponent, LegendComponent, TitleComponent, TooltipComponent, CanvasRenderer, SVGRenderer]);

type Option = echarts.ComposeOption<
  | BarSeriesOption
  | LineSeriesOption
  | GridComponentOption
  | LegendComponentOption
  | TitleComponentOption
  | TooltipComponentOption
>;

/** jsdom has no canvas: the chart draws as SVG there, at a fixed size until one is known. */
const RENDERER = /jsdom/i.test(navigator.userAgent) ? "svg" : "canvas";
const FALLBACK = { w: 640, h: 320 };
const FONT = { fontFamily: "'Inter Variable', system-ui, sans-serif", fontSize: 11 };
/** The plot's margins inside the chart (px): room for the title, legend and both axes. */
const GRID = { left: 64, right: 64, top: 56, bottom: 24 };
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The days of the month that carry a tick on the MONTH range. */
const MONTH_DAYS = [1, 6, 11, 16, 21, 26, 31];

const pad = (n: number) => String(n).padStart(2, "0");

/** A tick's text on the local wall clock: HH:mm, "ddd DD" (WEEK) or "DD MMM" (MONTH). */
function tickText(range: DashboardData["range"], ms: number): string {
  const d = new Date(ms);
  if (range === "week") return `${DAYS[d.getDay()]} ${pad(d.getDate())}`;
  if (range === "month") return `${pad(d.getDate())} ${MONTHS[d.getMonth()]}`;
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Where the x ticks go, on bucket edges: every 10 minutes (HOUR), every 3 hours from midnight
 * (DAY), every day (WEEK), on days 1, 6, 11, 16, 21, 26 and 31 (MONTH).
 */
function tickValues(d: DashboardData): number[] {
  if (d.buckets.length === 0) return [];
  const edges = d.buckets.map((b) => b.start_ms);
  edges.push(edges[edges.length - 1] + d.step_ms);
  return edges.filter((ms) => {
    const t = new Date(ms);
    switch (d.range) {
      case "hour":
        return t.getMinutes() % 10 === 0;
      case "day":
        return t.getHours() % 3 === 0;
      case "week":
        return true;
      case "month":
        return MONTH_DAYS.includes(t.getDate());
    }
  });
}

function chartOption(d: DashboardData, left: [number, number], right: [number, number]): Option {
  const ink = themeColour("ink");
  const muted = themeColour("muted");
  const line = themeColour("line");
  const first = d.buckets[0]?.start_ms ?? 0;
  const end = first + d.buckets.length * d.step_ms;
  const barsName = `${d.vname} per ${d.bucket}`;
  const ticks = tickValues(d);
  const axisLine = { lineStyle: { color: line } };
  const yAxis = (name: string, [min, max]: [number, number], nameGap: number) => ({
    type: "value" as const,
    min,
    max,
    name,
    nameLocation: "middle" as const,
    nameGap,
    nameTextStyle: { ...FONT, color: muted },
    axisLine: { show: true, ...axisLine },
    axisTick: { show: true, length: 2, ...axisLine },
    axisLabel: { ...FONT, color: muted, formatter: (v: number) => fmtCompact(v, 3) },
    splitLine: { show: false },
  });
  return {
    animation: false,
    textStyle: FONT,
    title: {
      left: 0,
      top: 0,
      text: `{t|${d.chart_title}}{s|   ${d.chart_sub}}`,
      textStyle: {
        rich: {
          t: { ...FONT, fontWeight: "bold", color: ink },
          s: { ...FONT, color: muted },
        },
      },
    },
    legend: {
      // A key, as the viewer's: clicking it hides nothing.
      selectedMode: false,
      left: GRID.left,
      top: 24,
      itemWidth: 12,
      itemHeight: 8,
      textStyle: { ...FONT, color: muted },
      data: [{ name: barsName, icon: "rect" }, { name: "cumulative" }],
    },
    tooltip: {
      trigger: "axis",
      backgroundColor: themeColour("raised"),
      borderColor: line,
      textStyle: { ...FONT, color: ink },
      formatter: (params) => {
        const list = Array.isArray(params) ? params : [params];
        const at = (list[0]?.value as [number, number] | undefined)?.[0];
        const head = at === undefined ? "" : tickText(d.range, at - d.step_ms / 2);
        const rows = list.map((p) => `${p.marker}${p.seriesName}  ${fmtSig((p.value as [number, number])[1], 4)}`);
        return [head, ...rows].join("<br/>");
      },
    },
    grid: GRID,
    xAxis: {
      type: "value",
      min: first,
      max: end,
      // The bars sit inside their buckets: the axis spans the buckets exactly.
      containShape: false,
      axisLine,
      axisTick: { length: 2, customValues: ticks, ...axisLine },
      axisLabel: {
        ...FONT,
        color: muted,
        customValues: ticks,
        hideOverlap: true,
        formatter: (v: number) => tickText(d.range, v),
      },
      splitLine: { show: true, lineStyle: { color: line, width: 0.5 } },
    },
    yAxis: [
      { ...yAxis(barsName, left, 48), splitLine: { show: true, lineStyle: { color: line, width: 0.5 } } },
      yAxis(`cumulative ${d.vname}`, right, 48),
    ],
    series: [
      {
        type: "bar",
        name: barsName,
        // 85 % of a bucket, centred in it.
        barWidth: "85%",
        itemStyle: { color: SIGNAL_COLOURS.accent, opacity: 0.85 },
        data: d.buckets.map((b) => [b.start_ms + d.step_ms / 2, b.vol]),
        z: 2,
      },
      {
        type: "line",
        name: "cumulative",
        yAxisIndex: 1,
        showSymbol: false,
        lineStyle: { color: ink, width: 1.6 },
        itemStyle: { color: ink },
        data: d.buckets.map((b) => [b.start_ms + d.step_ms / 2, b.cum]),
        z: 3,
      },
    ],
  };
}

export function VolumeChart({ data }: { data: DashboardData }) {
  const theme = useApp((s) => s.resolvedTheme);
  const box = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const size = useSize(box);
  /** The fitted ranges of the bar and the cumulative axes, kept between updates. */
  const left = useRef<[number, number]>([0, 1]);
  const right = useRef<[number, number]>([0, 1]);
  /** The range last drawn: a new one replaces the whole option, a new reply merges into it. */
  const drawn = useRef<DashboardData["range"] | null>(null);

  useEffect(() => {
    if (typeof ResizeObserver === "undefined" || !holder.current) return;
    const c = echarts.init(holder.current, null, { renderer: RENDERER, width: FALLBACK.w, height: FALLBACK.h });
    chart.current = c;
    return () => {
      c.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    if (size.w > 0 && size.h > 0) chart.current?.resize({ width: size.w, height: size.h });
  }, [size]);

  useEffect(() => {
    const vols = data.buckets.map((b) => b.vol);
    const cum = data.buckets.length ? data.buckets[data.buckets.length - 1].cum : 0;
    left.current = fitRange(left.current, 0, finiteMax(vols));
    right.current = fitRange(right.current, 0, cum);
    if (!chart.current) return;
    chart.current.setOption(chartOption(data, left.current, right.current), { notMerge: drawn.current !== data.range });
    drawn.current = data.range;
  }, [data, size, theme]);

  return (
    <div ref={box} className="relative h-full min-h-0 w-full overflow-hidden">
      <div ref={holder} role="img" aria-label="VOLUME chart" className="absolute inset-0" />
    </div>
  );
}
