import { fireEvent, render, screen } from "@testing-library/react";
import { ZoneMap } from "./ZoneMap";

const base = { label: "S1 zones", res: 8, lo: 0, hi: 400, palette: "BLUE", unit: "mm" } as const;

test("the zone map marks blocked and removed zones", () => {
  const blocked = new Uint8Array(64);
  blocked[3] = 1;
  const removed = new Uint8Array(64);
  removed[3] = removed[9] = 1;
  render(<ZoneMap {...base} values={new Float32Array(64)} blocked={blocked} removed={removed} />);
  const map = screen.getByLabelText("S1 zones");
  expect(map.tagName).toBe("CANVAS");
  expect(map.title).toBe("S1 zones · 64 values · 1 blocked · 2 removed");
});

test("the zone under the mouse is named with its value", () => {
  const values = new Float32Array(64);
  values[17] = 152;
  render(<ZoneMap {...base} values={values} />);
  const map = screen.getByLabelText("S1 zones");
  vi.spyOn(map, "getBoundingClientRect").mockReturnValue({ left: 10, top: 20, width: 160 } as DOMRect);
  expect(map.title).toBe("S1 zones · 64 values");
  fireEvent.mouseMove(map, { clientX: 35, clientY: 65 });
  expect(map.title).toBe("S1 zones · 64 values\n3,2: 152 mm");
  fireEvent.mouseLeave(map);
  expect(map.title).toBe("S1 zones · 64 values");
});

test("a zone with no reading reads 0 in the raw view", () => {
  render(<ZoneMap {...base} raw values={new Float32Array(64).fill(-3)} />);
  const map = screen.getByLabelText("S1 zones");
  vi.spyOn(map, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 160 } as DOMRect);
  fireEvent.mouseMove(map, { clientX: 5, clientY: 5 });
  expect(map.title).toContain("1,1: 0 mm");
});

test("a distance is written in white on a dark cell and in black on a light one", () => {
  const values = new Float32Array(64);
  values[1] = 400;
  render(<ZoneMap {...base} raw values={values} />);
  // BLUE runs from a light colour to a dark one.
  expect(screen.getByTestId("zone-0-0")).toHaveStyle({ color: "#000000" });
  expect(screen.getByTestId("zone-0-1")).toHaveStyle({ color: "#ffffff" });
});
