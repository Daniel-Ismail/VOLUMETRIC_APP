import type { DataColumn } from "../../backend/types";
import { copyText, tsvOf } from "./clipboard";

const COLUMNS: DataColumn[] = [
  { key: "t", title: "Time", kind: "time", measure: "none", agg: "none" },
  { key: "peak_mm", title: "Peak", kind: "number", measure: "mm", agg: "max" },
  { key: "text", title: "Text", kind: "text", measure: "none", agg: "none" },
];

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "execCommand");
});

test("tsvOf writes a header and a line a row", () => {
  const rows = [["2026-12-24 10:20:30", 381, "a\tb\nc"], ["2026-12-24 10:20:31", null, ""]];
  expect(tsvOf(COLUMNS, rows, "cm", "h")).toBe(
    "Time\tPeak (cm)\tText\n2026-12-24 10:20:30\t38.1\ta b c\n2026-12-24 10:20:31\t\t",
  );
});

test("copied flows, volumes and counts are plain numbers", () => {
  const columns: DataColumn[] = [
    { key: "flow_mm3s", title: "Flow", kind: "number", measure: "mm3s", agg: "mean" },
    { key: "vol_m3", title: "Volume", kind: "number", measure: "m3", agg: "sum" },
    { key: "frames", title: "Frames", kind: "count", measure: "none", agg: "sum" },
  ];
  expect(tsvOf(columns, [[2.6e8, 2.5, 13500], [4.62e8, 1234.5, 0]], "mm", "h")).toBe(
    "Flow (L/h)\tVolume (L)\tFrames\n936000\t2500.00\t13500\n1663200\t1234500.00\t0",
  );
});

test("copyText falls back to a hidden text box", async () => {
  vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
  let copied = "";
  document.execCommand = vi.fn(() => {
    copied = (document.activeElement as HTMLTextAreaElement).value;
    return true;
  });
  expect(await copyText("one\ttwo")).toBe(true);
  expect(copied).toBe("one\ttwo");
  expect(document.querySelector("textarea")).toBeNull();
  document.execCommand = vi.fn(() => false);
  expect(await copyText("x")).toBe(false);
});
