import type { Tile as TileHead } from "../backend/types";
import { TONE_TEXT } from "./tone";

export type TileProps = TileHead & {
  /** A colour for the value instead of its tone (a CSS colour). */
  color?: string;
  className?: string;
};

/** A key figure: caption, value with its unit, and a sub line, each in its tone; long texts are cut. */
export function Tile({ caption, value, unit, tone, sub, sub_tone, color, className = "" }: TileProps) {
  return (
    <div
      role="group"
      aria-label={caption}
      className={`flex min-w-0 flex-col gap-1 rounded-md border border-line bg-raised p-3 ${className}`}
    >
      <span className="flex items-baseline justify-between gap-2">
        <span className="whitespace-pre text-xs font-semibold tracking-wide text-muted">{caption}</span>
        {unit && <span className="text-xs text-muted">{unit}</span>}
      </span>
      <span
        className={`num overflow-hidden whitespace-pre text-lg font-semibold ${color ? "" : TONE_TEXT[tone]}`}
        style={color ? { color } : undefined}
      >
        {value}
      </span>
      {sub && <span className={`overflow-hidden whitespace-pre text-xs ${TONE_TEXT[sub_tone]}`}>{sub}</span>}
    </div>
  );
}
