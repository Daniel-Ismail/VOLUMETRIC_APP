import { cellInk, contrastRatio } from "./contrast";
import { TOKENS } from "./theme";

test("white on black is 21", () => expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 0));

test.each(["light", "dark"] as const)("%s theme text meets 4.5:1", (t) => {
  const c = TOKENS[t];
  for (const bg of [c.bg, c.surface, c.chrome]) {
    for (const fg of [c.ink, c["ink-2"], c.muted]) expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  }
  // The sensors' colours are written as text too: labels, legends and chips.
  for (const bg of [c.bg, c.surface]) {
    for (const s of ["s1", "s2", "s3", "s4", "s5"] as const) {
      expect(contrastRatio(c[s], bg), `${s} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  }
  // The axes and the legend of the 3D view stand on its background.
  for (const bg of [c["scene-top"], c["scene-bottom"]]) {
    for (const fg of [c["ink-2"], c.muted]) expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  }
  expect(contrastRatio(c.ok, c["ok-face"])).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(c.warn, c["warn-face"])).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(c.bad, c["bad-face"])).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(c["accent-strong-ink"], c["accent-strong"])).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(c["badge-ink"], c.badge)).toBeGreaterThanOrEqual(4.5);
  // The page in view in the sidebar, and what is hovered or carries a quiet tone.
  expect(contrastRatio(c.accent, c["accent-soft"])).toBeGreaterThanOrEqual(4.5);
  for (const fg of [c.ink, c["ink-2"], c.muted]) {
    expect(contrastRatio(fg, c["line-soft"])).toBeGreaterThanOrEqual(4.5);
  }
  // The status line writes the warnings in their tones on the chrome.
  for (const fg of [c.ok, c.warn, c.bad, c.accent]) expect(contrastRatio(fg, c.chrome)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(c["console-ink"], c.console)).toBeGreaterThanOrEqual(4.5);
});

test("the ink over a data colour is black or white, whichever reads better, and always at 4.5:1", () => {
  expect(cellInk("#0b0b24")).toBe("#ffffff");
  expect(cellInk("#fff6c8")).toBe("#000000");
  // Either side of the grey on which both read alike.
  expect(cellInk("#757575")).toBe("#ffffff");
  expect(cellInk("#767676")).toBe("#000000");
  for (const colour of ["#0b0b24", "#fff6c8", "#757575", "#767676", "#e5452f"]) {
    expect(contrastRatio(cellInk(colour), colour)).toBeGreaterThanOrEqual(4.5);
  }
});
