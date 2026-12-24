import type { ReactNode } from "react";
import type { Tone } from "../backend/types";
import { TONE_FILL } from "./tone";

export interface ChipProps {
  text: string;
  tone: Tone;
  icon?: ReactNode;
  title?: string;
  onClick?(): void;
}

/** A small state on the soft face of its tone, 22 px tall; a long text is cut. */
export function Chip({ text, tone, icon, title, onClick }: ChipProps) {
  const face = `inline-flex h-[22px] min-w-0 items-center gap-1 whitespace-nowrap rounded-full px-2 text-xs font-semibold ${TONE_FILL[tone]}`;
  const body = (
    <>
      {icon}
      <span className="truncate">{text}</span>
    </>
  );
  if (!onClick) return <span title={title} className={face}>{body}</span>;
  // As a button it keeps its look inside a 32 px tall hit area.
  return (
    <button type="button" title={title} onClick={onClick} className="group inline-flex min-h-8 min-w-0 items-center rounded-full">
      <span className={`${face} transition-opacity duration-150 group-hover:opacity-85`}>{body}</span>
    </button>
  );
}
