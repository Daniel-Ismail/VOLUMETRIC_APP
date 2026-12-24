import type { DataColumn } from "../../backend/types";
import { displayNumber, filterText, storedNumber, warnNeedle } from "./filters";

function col(measure: DataColumn["measure"], title: string, kind: DataColumn["kind"] = "number", key = "x"): DataColumn {
  return { key, title, kind, measure, agg: "none" };
}

test("typed numbers go to the stored unit and back", () => {
  expect(storedNumber(200, col("mm", "Peak"), "mm", "h")).toBe(200);
  expect(storedNumber(0.2, col("mm", "Peak"), "m", "h")).toBe(200);
  expect(storedNumber(30, col("mm3", "On belt"), "mm", "h")).toBe(3e7);
  expect(storedNumber(36, col("mm3s", "Flow"), "m", "h")).toBe(1e7);
  expect(storedNumber(500, col("m3", "Volume"), "mm", "h")).toBe(0.5);
  expect(storedNumber(2, col("t", "Mass"), "mm", "h")).toBe(2);
  expect(storedNumber(120, col("mms", "Belt speed"), "m", "min")).toBe(2000);
  expect(storedNumber(15, col("hz", "Rate"), "in", "h")).toBe(15);
  for (const measure of ["mm3", "mm3s", "m3", "t", "mms", "mm", "pct"] as const) {
    const c = col(measure, "X");
    expect(displayNumber(storedNumber(12.5, c, "ft", "min"), c, "ft", "min")).toBeCloseTo(12.5, 9);
  }
});

test("a filter reads in the display unit", () => {
  const peak = col("mm", "Peak");
  expect(filterText({ column: "x", op: "min", value: 200 }, peak, "cm", "h")).toBe("Peak (cm) ≥ 20");
  expect(filterText({ column: "x", op: "max", value: 300 }, peak, "mm", "h")).toBe("Peak (mm) ≤ 300");
  const text = col("none", "Text", "text");
  expect(filterText({ column: "x", op: "contains", value: "tare" }, text, "mm", "h")).toBe("Text contains “tare”");
  expect(filterText({ column: "x", op: "in", value: [1] }, col("none", "Live", "flag"), "mm", "h")).toBe("Live: yes");
  const key = col("none", "Key", "text", "key");
  expect(filterText({ column: "key", op: "in", value: ["dirty", "dirty:1", "wander"] }, key, "mm", "h")).toBe(
    "Key: dirty, wander",
  );
});

test("what is typed for the warnings of a second finds their keys", () => {
  expect(warnNeedle("window dirty S3")).toBe("dirty:3");
  expect(warnNeedle("No speed")).toBe("no-speed");
  expect(warnNeedle("S2")).toBe(":2");
  expect(warnNeedle("wan")).toBe("wan");
});
