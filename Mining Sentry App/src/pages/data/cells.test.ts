import type { DataColumn } from "../../backend/types";
import { uflow } from "../../lib/units";
import { columnTitle, formatCell, formatTotal, warnText } from "./cells";

function col(kind: DataColumn["kind"], measure: DataColumn["measure"], title = "X", key = "x"): DataColumn {
  return { key, title, kind, measure, agg: "none" };
}

test("formatCell converts stored units", () => {
  expect(formatCell(1.2e6, col("number", "mm3"), "m", "min")).toBe("0.0012");
  expect(formatCell(2000, col("number", "mms"), "m", "min")).toBe("120");
  expect(formatCell(260, col("number", "mms"), "mm", "h")).toBe("936000");
  expect(formatCell(2.5, col("number", "m3"), "mm", "min")).toBe("2500.00");
  expect(formatCell(1.2e7, col("number", "mm3s"), "m", "h")).toBe(uflow(1.2e7, "m", "h"));
  expect(formatCell(1.6, col("number", "t"), "mm", "h")).toBe("1.6");
  expect(formatCell(381.4, col("number", "mm"), "mm", "h")).toBe("381");
  expect(formatCell(12.34, col("number", "pct"), "mm", "h")).toBe("12.3");
  expect(formatCell(15, col("number", "hz"), "mm", "h")).toBe("15.0");
  expect(formatCell(3600, col("number", "s"), "mm", "h")).toBe("3600");
  expect(formatCell(12345, col("count", "none"), "mm", "h")).toBe("12345");
  expect(formatCell(1, col("flag", "none"), "mm", "h")).toBe("yes");
  expect(formatCell(0, col("flag", "none"), "mm", "h")).toBe("no");
  expect(formatCell("tare saved", col("text", "none"), "mm", "h")).toBe("tare saved");
  expect(formatCell("2026-12-24 10:20:30", col("time", "none"), "mm", "h")).toBe("2026-12-24 10:20:30");
  expect(formatCell(null, col("number", "mm"), "mm", "h")).toBe("");
});

test("a large figure is a plain number to the last digit", () => {
  const flow = col("number", "mm3s");
  expect(formatCell(2.6e8, flow, "mm", "h")).toBe("936000");
  expect(formatCell(4.62e8, flow, "mm", "h")).toBe("1663200");
  expect(formatCell(1.0677e7, flow, "mm", "h")).toBe("38437");
  expect(formatCell(1e5, flow, "m", "h")).toBe("0.36");
  expect(formatCell(1.234567e12, col("number", "mm3"), "mm", "h")).toBe("1234567.00");
  expect(formatCell(12345.6, col("number", "t"), "mm", "h")).toBe("12346");
  expect(formatTotal(4.62e8, flow, "mm", "h")).toBe("1663200");
});

test("a stopped belt reads 0 and not nothing", () => {
  expect(formatCell(0, col("number", "mms"), "m", "min")).toBe("0");
});

test("columnTitle names the display unit", () => {
  expect(columnTitle(col("number", "m3", "Volume"), "m", "h")).toBe("Volume (m³)");
  expect(columnTitle(col("number", "mm3s", "Flow"), "mm", "h")).toBe("Flow (L/h)");
  expect(columnTitle(col("number", "mms", "Belt speed"), "m", "min")).toBe("Belt speed (m/min)");
  expect(columnTitle(col("number", "mm", "Centre"), "mm", "h")).toBe("Centre (mm)");
  expect(columnTitle(col("number", "pct", "Occupied"), "mm", "h")).toBe("Occupied (%)");
  expect(columnTitle(col("number", "s", "Live s"), "mm", "h")).toBe("Live (s)");
  expect(columnTitle(col("number", "s", "Duration"), "mm", "h")).toBe("Duration (s)");
  expect(columnTitle(col("count", "s", "Warnings"), "mm", "h")).toBe("Warnings (s)");
  expect(columnTitle(col("number", "hz", "Rate S1"), "mm", "h")).toBe("Rate S1 (Hz)");
  expect(columnTitle(col("count", "none", "Blocked S1"), "mm", "h")).toBe("Blocked S1");
  expect(columnTitle(col("number", "t", "Mass"), "in", "h")).toBe("Mass (ton)");
  expect(columnTitle(col("text", "none", "Text"), "mm", "h")).toBe("Text");
});

test("a total of a flag or of a text is a count", () => {
  expect(formatTotal(86400, col("flag", "none"), "mm", "h")).toBe("86400");
  expect(formatTotal(1200, col("text", "none"), "mm", "h")).toBe("1200");
  expect(formatTotal(400, col("number", "mm"), "mm", "h")).toBe("400");
  expect(formatTotal(null, col("number", "mm"), "mm", "h")).toBe("");
});

test("the warning keys of a second read as short texts", () => {
  expect(warnText("dirty:3,wander,no-speed")).toBe("window dirty S3, wander, no speed");
  expect(formatCell("no-data:1,blocked", col("text", "none", "Warnings", "warn"), "mm", "h")).toBe("no data S1, blocked");
});
