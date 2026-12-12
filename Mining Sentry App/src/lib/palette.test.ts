import { PALETTES, colorAt } from "./palette";

function rgb(hex: string): [number, number, number] {
  const v = parseInt(hex.substring(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

test("colorAt ends on the first and the last stop", () => {
  for (const name of ["THERMAL", "CLASSIC"] as const) {
    const stops = PALETTES[name];
    expect(colorAt(name, 0)).toEqual(rgb(stops[0][1]));
    expect(colorAt(name, 1)).toEqual(rgb(stops[stops.length - 1][1]));
    expect(colorAt(name, -1)).toEqual(rgb(stops[0][1]));
    expect(colorAt(name, 2)).toEqual(rgb(stops[stops.length - 1][1]));
  }
});

test("halfway between two stops is their mean", () => {
  const [[t0, c0], [t1, c1]] = PALETTES.THERMAL;
  const a = rgb(c0);
  const b = rgb(c1);
  const mid = colorAt("THERMAL", (t0 + t1) / 2);
  for (let i = 0; i < 3; i++) expect(mid[i]).toBeCloseTo((a[i] + b[i]) / 2, 9);
});
