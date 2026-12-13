// The look of the spike monitor's chart axes in the theme in force.

import type uPlot from "uplot";
import { themeColour } from "../../lib/theme";

export const FONT = "11px 'Inter Variable', system-ui, sans-serif";
export const BOLD = "700 11px 'Inter Variable', system-ui, sans-serif";

/** Tick labels, grid and ticks of an axis, read from the theme when called. */
export function axisStyle(): uPlot.Axis {
  return {
    stroke: themeColour("muted"),
    font: FONT,
    grid: { stroke: themeColour("line"), width: 0.5 },
    ticks: { stroke: themeColour("line"), width: 1, size: 3 },
  };
}
