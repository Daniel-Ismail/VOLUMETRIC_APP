// How well a text reads on its background, as WCAG 2 measures it.

/** The relative luminance of "#rrggbb": 0 black, 1 white. */
function luminance(hex: string): number {
  const v = parseInt(hex.substring(1), 16);
  const [r, g, b] = [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast ratio of two "#rrggbb" colours, 1 to 21; text needs 4.5, large text 3. */
export function contrastRatio(fg: string, bg: string): number {
  const a = luminance(fg);
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** The better of black and white on a cell of colour `colour` ("#rrggbb"). */
export function cellInk(colour: string): "#000000" | "#ffffff" {
  // Text over data colours, not a theme token: only this pair keeps 4.5:1 on every colour.
  return contrastRatio("#000000", colour) >= contrastRatio("#ffffff", colour) ? "#000000" : "#ffffff";
}
