import type { Tile as TileHead } from "../backend/types";
import { TONE_TEXT } from "./tone";

export type TileProps = TileHead & { className?: string };

/** A key figure: caption, value with its unit, and a sub line, each in its tone. */
export function Tile({ caption, value, unit, tone, sub, sub_tone, className = "" }: TileProps) {
  return (
    <div className={`flex min-w-0 flex-col gap-1 rounded-md border border-line bg-raised p-3 ${className}`}>
      <span className="text-xs font-semibold tracking-wide text-muted">{caption}</span>
      <span className="flex items-baseline gap-1">
        <span className={`num text-lg font-semibold ${TONE_TEXT[tone]}`}>{value}</span>
        {unit && <span className="text-xs text-muted">{unit}</span>}
      </span>
      {sub && <span className={`whitespace-pre text-xs ${TONE_TEXT[sub_tone]}`}>{sub}</span>}
    </div>
  );
}
