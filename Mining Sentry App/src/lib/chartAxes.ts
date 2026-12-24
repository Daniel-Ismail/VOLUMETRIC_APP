// The look of the uPlot chart axes in the theme in force, shared by every chart.

import type uPlot from "uplot";
import { themeColour } from "./theme";

/** The font family of every chart. */
export const FAMILY = "'Source Sans 3 Variable', system-ui, sans-serif";

/** A chart font of `px` pixels, bold or regular. */
export function chartFont(px: number, bold = false): string {
  return `${bold ? "700 " : ""}${px}px ${FAMILY}`;
}

/** The size of tick labels and axis titles (px). */
export const CHART_FONT_PX = 11;
export const CHART_FONT = chartFont(CHART_FONT_PX);
/** The width of a y axis (px), the same on every chart so the plot areas line up. */
export const Y_AXIS_SIZE = 48;

/** Tick labels, axis title, grid and ticks of an axis, read from the theme when called. */
export function axisStyle(): uPlot.Axis {
  return {
    stroke: themeColour("muted"),
    font: CHART_FONT,
    labelFont: CHART_FONT,
    grid: { stroke: themeColour("line"), width: 0.5 },
    ticks: { stroke: themeColour("line"), width: 1, size: 3 },
  };
}
