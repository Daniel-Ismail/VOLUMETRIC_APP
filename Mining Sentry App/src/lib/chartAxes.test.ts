import { CHART_FONT, chartFont } from "./chartAxes";

test("chart fonts are built from a size and the family", () => {
  expect(CHART_FONT).toBe("11px 'Source Sans 3 Variable', system-ui, sans-serif");
  expect(chartFont(22, true)).toBe("700 22px 'Source Sans 3 Variable', system-ui, sans-serif");
});
