import { render } from "@testing-library/react";
import type uPlot from "uplot";
import { SIGNAL_COLOURS } from "../../lib/theme";
import { Histogram, midSteps, stepsMid } from "./Histogram";

/** The options of every chart made. */
const made: uPlot.Options[] = [];

vi.mock("uplot", () => {
  class FakePlot {
    static pxRatio = 1;
    static paths = { bars: () => () => null, stepped: () => () => null };
    constructor(opts: uPlot.Options) {
      made.push(opts);
    }
    setData() {}
    setSize() {}
    destroy() {}
  }
  return { default: FakePlot };
});
vi.mock("../../lib/useSize", () => ({ useSize: () => ({ w: 400, h: 200 }) }));

beforeEach(() => {
  made.length = 0;
});

test("the histogram is a mid-aligned step line in the accent colour, without a fill", () => {
  render(
    <Histogram
      label="EXCESS chart"
      bins={{ x: [10, 30, 50], y: [3, null, 1] }}
      range={[0, 1200]}
      xLabel="mm above highest neighbour"
      line={{ x: 120, label: "  SPIKE 120 mm" }}
      colour="#F7A23B"
      side="left"
    />,
  );
  expect(made).toHaveLength(1);
  const series = made[0].series[1];
  expect(series.fill).toBeUndefined();
  expect(series.stroke).toBe(SIGNAL_COLOURS.accent);
  expect(series.width).toBe(1.4);
  expect(series.paths).toBe(stepsMid);
  // The x axis still reads millimetres: the data's x are the bin centres.
  expect(made[0].scales?.x?.time).toBe(false);
  // The dashed limit line is drawn by the draw hook.
  expect(made[0].hooks?.draw).toHaveLength(1);
});

test("midSteps follows matplotlib's steps-mid, breaking at empty bins", () => {
  // Steps halfway between the centres; the first and the last bin start and end at their
  // centre; an empty bin (null or NaN) leaves a gap.
  expect(midSteps([10, 30, 50, 70], [5, null, 2, 3])).toEqual([
    [
      [10, 5],
      [20, 5],
    ],
    [
      [40, 2],
      [60, 2],
      [60, 3],
      [70, 3],
    ],
  ]);
  // A lone bin spans its centre ± 10 mm.
  expect(midSteps([10, 30, 50], [null, 4, Number.NaN])).toEqual([
    [
      [20, 4],
      [40, 4],
    ],
  ]);
  expect(midSteps([10], [7])).toEqual([
    [
      [10, 7],
      [10, 7],
    ],
  ]);
  expect(midSteps([], [])).toEqual([]);
});
