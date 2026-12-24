import { contrastRatio } from "./contrast";
import { AutoRange, PALETTES, PALETTE_ORDER, colorAt, niceUp, readable, resolvePalette, type PaletteName, type Rgb } from "./palette";
import { TOKENS } from "./theme";

function rgb(hex: string): [number, number, number] {
  const v = parseInt(hex.substring(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

test("colorAt ends on the first and the last stop", () => {
  for (const name of ["THERMAL", "CLASSIC", "BLUE"] as const) {
    const stops = PALETTES[name];
    expect(colorAt(name, 0)).toEqual(rgb(stops[0][1]));
    expect(colorAt(name, 1)).toEqual(rgb(stops[stops.length - 1][1]));
    expect(colorAt(name, -1)).toEqual(rgb(stops[0][1]));
    expect(colorAt(name, 2)).toEqual(rgb(stops[stops.length - 1][1]));
  }
});

test("AUTO resolves by theme", () => {
  expect(resolvePalette("AUTO", true)).toBe("THERMAL");
  expect(resolvePalette("AUTO", false)).toBe("BLUE");
  expect(resolvePalette("CLASSIC", false)).toBe("CLASSIC");
});

test("BLUE runs from light to deep blue", () => {
  const [r0, g0, b0] = colorAt("BLUE", 0);
  const [r1, g1, b1] = colorAt("BLUE", 1);
  expect(r0 + g0 + b0).toBeGreaterThan(600);
  expect(r1 + g1 + b1).toBeLessThan(150);
  expect(b1).toBeGreaterThan(r1);
});

test("the palette button's order is the engine's", () => {
  expect(PALETTE_ORDER).toEqual(["THERMAL", "CLASSIC", "BLUE", "AUTO"]);
});

test("halfway between two stops is their mean", () => {
  const [[t0, c0], [t1, c1]] = PALETTES.THERMAL;
  const a = rgb(c0);
  const b = rgb(c1);
  const mid = colorAt("THERMAL", (t0 + t1) / 2);
  for (let i = 0; i < 3; i++) expect(mid[i]).toBeCloseTo((a[i] + b[i]) / 2, 9);
});

const hexOf = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

test.each(["light", "dark"] as const)("every palette colour made readable meets 3:1 on the %s tile face", (theme) => {
  const face = TOKENS[theme].chrome;
  for (const name of Object.keys(PALETTES) as PaletteName[]) {
    for (let i = 0; i <= 20; i++) {
      const raw = colorAt(name, i / 20);
      const out = readable(raw, theme);
      expect(contrastRatio(hexOf(out), face), `${name} ${i / 20}`).toBeGreaterThanOrEqual(3);
      // A colour that reads already stays as it is.
      if (contrastRatio(hexOf(raw), face) >= 3) expect(out).toEqual(raw);
    }
  }
});

test("niceUp takes the next round number", () => {
  expect(niceUp(123)).toBe(150);
  expect(niceUp(0.9999 * 200)).toBe(200);
  expect(niceUp(201)).toBe(250);
  expect(niceUp(0.042)).toBeCloseTo(0.05, 12);
  expect(niceUp(9000)).toBe(10000);
});

test("AutoRange grows at once and keeps the top while the peak is remembered", () => {
  const auto = new AutoRange();
  expect(auto.update(400, 0, 0, "mm")).toBe(500);
  expect(auto.update(900, 10, 0, "mm")).toBe(1000);
  expect(auto.update(400, 11, 0, "mm")).toBe(1000);
  // The 900 mm peak is remembered for 3 s, so the top stays.
  expect(auto.update(400, 12.1, 0, "mm")).toBe(1000);
  expect(auto.update(400, 13.1, 0, "mm")).toBe(500);
});

test("AutoRange shrinks only 2 s after its last change", () => {
  const auto = new AutoRange();
  expect(auto.update(900, 0, 0, "mm")).toBe(1000);
  auto.update(400, 0.1, 0, "mm");
  auto.update(100, 1, 0, "mm");
  expect(auto.update(100, 3.05, 0, "mm")).toBe(500);
  // Only 100 mm is left in the memory, but the last change was 0.15 s ago.
  expect(auto.update(100, 3.2, 0, "mm")).toBe(500);
  expect(auto.update(100, 5.1, 0, "mm")).toBe(150);
});

test("AutoRange takes round numbers of the display unit and stays above FROM", () => {
  const auto = new AutoRange();
  // 440 mm is 17.3 in: the next round number is 20 in.
  expect(auto.update(400, 0, 0, "in")).toBeCloseTo(20 * 25.4, 9);
  auto.reset();
  // An empty belt: at least FROM + 30 mm, rounded up.
  expect(auto.update(0, 10, 100, "mm")).toBe(150);
});
