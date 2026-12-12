// The tare terminal: light text on the console face, newest line at the bottom, the font sized
// so that 60 characters fit across, as the viewer's.

import { useRef } from "react";
import { useSize } from "../../lib/useSize";

/** Characters that fit across. */
const COLS = 60;
/** Monospace glyph width per px of font size; the font size range (px). */
const GLYPH_W = 0.6;
const FONT_MIN = 7;
const FONT_MAX = 11;

export function Terminal({ lines }: { lines: string[] }) {
  const box = useRef<HTMLDivElement>(null);
  const { w } = useSize(box);
  const size = w > 0 ? Math.min(Math.max(w / (COLS * GLYPH_W), FONT_MIN), FONT_MAX) : FONT_MAX;
  return (
    <div
      ref={box}
      role="log"
      aria-label="tare log"
      className="num flex min-h-0 flex-1 flex-col justify-end overflow-hidden whitespace-pre rounded-md border border-line bg-console p-2 leading-snug text-console-ink"
      style={{ fontSize: `${size}px` }}
    >
      {lines.map((line, i) => (
        <div key={i}>{line}</div>
      ))}
    </div>
  );
}
