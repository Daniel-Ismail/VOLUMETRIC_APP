import type { ReactNode } from "react";
import type { Tone } from "../backend/types";
import { TONE_FILL } from "./tone";

export interface PillProps {
  /** Shown as published, spaces kept; a long text is cut. */
  text: string;
  tone: Tone;
  icon?: ReactNode;
  onClick?(): void;
  title?: string;
  /** What a click does, where the text does not say it. */
  label?: string;
  disabled?: boolean;
  /** Keeps its width where the row is too narrow; without it the text is cut to fit. */
  fixed?: boolean;
}

/** A rounded status pill with bold text on the soft face of its tone. */
export function Pill({ text, tone, icon, onClick, title, label, disabled, fixed = false }: PillProps) {
  const shrink = fixed ? "shrink-0" : "min-w-0";
  const cls = `inline-flex h-6 ${shrink} max-w-80 items-center gap-1 whitespace-pre rounded-full px-3 text-xs font-bold tracking-wide ${TONE_FILL[tone]}`;
  const body = (
    <>
      {icon}
      <span className="truncate">{text}</span>
    </>
  );
  // A clickable pill keeps its look inside a 32 px tall hit area.
  return onClick ? (
    <button
      type="button"
      title={title}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`group inline-flex min-h-8 ${shrink} items-center rounded-full disabled:opacity-50`}
    >
      <span className={`${cls} transition-opacity duration-150 group-hover:opacity-85`}>{body}</span>
    </button>
  ) : (
    <span title={title} className={cls}>
      {body}
    </span>
  );
}
