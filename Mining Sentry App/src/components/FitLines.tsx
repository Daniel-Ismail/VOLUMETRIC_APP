// Monospace lines at the largest font size that fits their box: the serial console, the RAW
// matrices and the tare terminal.

import { useRef } from "react";
import { useSize } from "../lib/useSize";

/** Monospace glyph width and line height per px of font size; the font size range (px). */
const GLYPH_W = 0.6;
const LINE_H = 1.3;
const FONT_MIN = 7;
const FONT_MAX = 13;
const FONT_UNSIZED = 11;

/**
 * The box `cols` characters by `rows` lines need at the smallest size (px, whole pixels): a
 * box kept at least this large never cuts its lines.
 */
export function fitMinimum(cols: number, rows: number): { w: number; h: number } {
  return { w: Math.ceil(cols * GLYPH_W * FONT_MIN), h: Math.ceil(rows * LINE_H * FONT_MIN) };
}

export interface FitLinesProps {
  lines: string[];
  /** Characters that must fit across; the longest line when not given. */
  cols?: number;
  className?: string;
}

/** Monospace lines at the largest font size that fits the box. */
export function FitLines({ lines, cols, className = "" }: FitLinesProps) {
  const box = useRef<HTMLDivElement>(null);
  const { w, h } = useSize(box);
  const across = cols ?? Math.max(1, ...lines.map((l) => l.length));
  const fit = Math.min(w / (across * GLYPH_W), h / (Math.max(lines.length, 1) * LINE_H));
  // Whole pixels, rounded down: an engine that renders text at whole pixel sizes (WebKitGTK)
  // would otherwise round 11.7 px up and cut the lines.
  const size = w > 0 && h > 0 ? Math.floor(Math.min(Math.max(fit, FONT_MIN), FONT_MAX)) : FONT_UNSIZED;
  return (
    <div ref={box} className={`min-h-0 flex-1 overflow-hidden ${className}`}>
      <pre className="num m-0" style={{ fontSize: `${size}px`, lineHeight: LINE_H }}>
        {lines.join("\n")}
      </pre>
    </div>
  );
}
