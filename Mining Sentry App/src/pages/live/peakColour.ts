import { contrastRatio } from "../../lib/contrast";
import { colorAt, hexRgb, rgbHex, type PaletteName, type Rgb } from "../../lib/palette";
import { TOKENS } from "../../lib/theme";
import type { ResolvedTheme } from "../../state/store";

/** The least contrast of text below 22 px. */
const LEAST_CONTRAST = 4.5;
/** How far the colour goes towards the ink in one step. */
const STEP = 0.05;

/**
 * The colour a height of `mm` is written in: that of the palette over the range `lo`..`hi` (mm),
 * brought towards the ink only as far as it takes to read on a card of the theme.
 */
export function peakColour(palette: PaletteName, mm: number, lo: number, hi: number, theme: ResolvedTheme): string {
  const { surface, ink } = TOKENS[theme];
  const colour = colorAt(palette, (mm - lo) / (hi - lo));
  const end = hexRgb(ink);
  for (let k = 0; k < 1; k += STEP) {
    const text = rgbHex(colour.map((c, i) => c + (end[i] - c) * k) as Rgb);
    if (contrastRatio(text, surface) >= LEAST_CONTRAST) return text;
  }
  return ink;
}
