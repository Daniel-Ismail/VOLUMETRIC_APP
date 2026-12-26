import { act, fireEvent, render, screen } from "@testing-library/react";
import { useApp } from "../../state/store";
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

test("distances are written in the display unit", () => {
  render(<ZoneMap {...base} unit="cm" raw values={new Float32Array(64).fill(812.4)} />);
  expect(screen.getByTestId("zone-0-0").textContent).toBe("81.2");
});

test("texts too wide for their cells stand closer together", () => {
  const closer = (unit: "mm" | "in", size: number) => {
    const { unmount } = render(<ZoneMap {...base} unit={unit} size={size} raw values={new Float32Array(64).fill(812.4)} />);
    const tight = screen.getByTestId("zone-0-0").parentElement!.className.includes("tracking-");
    unmount();
    return tight;
  };
  // "812" and "31.98" in cells of 20, 27 and 50 px.
  expect([closer("mm", 160), closer("in", 160), closer("in", 216), closer("in", 400)]).toEqual([false, true, true, false]);
});

test("a distance is written in white on a dark cell and in black on a light one", () => {
  const values = new Float32Array(64);
  values[1] = 400;
  render(<ZoneMap {...base} raw values={values} />);
  // BLUE runs from a light colour to a dark one.
  expect(screen.getByTestId("zone-0-0")).toHaveStyle({ color: "#000000" });
  expect(screen.getByTestId("zone-0-1")).toHaveStyle({ color: "#ffffff" });
});

test("a blocked zone's distance reads on the warning colour", () => {
  const blocked = new Uint8Array(64);
  blocked[0] = 1;
  // At the dark end of BLUE both would be written in white.
  const map = <ZoneMap {...base} raw values={new Float32Array(64).fill(400)} blocked={blocked} />;
  for (const [theme, ink] of [["dark", "#000000"], ["light", "#ffffff"]] as const) {
    act(() => useApp.setState({ resolvedTheme: theme }));
    const { unmount } = render(map);
    expect(screen.getByTestId("zone-0-0")).toHaveStyle({ color: ink });
    expect(screen.getByTestId("zone-0-1")).toHaveStyle({ color: "#ffffff" });
    unmount();
  }
  act(() => useApp.setState({ resolvedTheme: "dark" }));
});

test("a frame of 4×4 zones has sixteen cells twice the size", () => {
  const values = Float32Array.from({ length: 16 }, (_, i) => i * 100);
  render(<ZoneMap {...base} res={4} raw values={values} />);
  const map = screen.getByLabelText("S1 zones");
  expect(map.title).toBe("S1 zones · 16 values");
  expect(screen.getAllByTestId(/^zone-/)).toHaveLength(16);
  expect(screen.getByTestId("zone-3-3").textContent).toBe("1500");
  vi.spyOn(map, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 160 } as DOMRect);
  fireEvent.mouseMove(map, { clientX: 85, clientY: 45 });
  expect(map.title).toContain("2,3: 600 mm");
});
