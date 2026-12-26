// How a value is set in its cell: in the figures' own face where it fits, else narrower.

/** The width of one character at 11 px (px): the mono face, the sans face, and the margin both keep. */
const MONO = 6.6;
const SANS = 5.5;
const MARGIN = 2;

export type CellText = "mono" | "sans" | "tight";

/** The face for texts of up to `chars` characters in cells `width` px wide; "tight" is the sans face set closer. */
export function cellText(chars: number, width: number): CellText {
  if (chars * MONO + MARGIN <= width) return "mono";
  return chars * SANS + MARGIN <= width ? "sans" : "tight";
}
