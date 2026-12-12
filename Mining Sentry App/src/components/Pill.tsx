import type { Tone } from "../backend/types";
import { TONE_FILL } from "./tone";

export interface PillProps {
  /** Shown as published, spaces kept. */
  text: string;
  tone: Tone;
  onClick?(): void;
  title?: string;
}

/** A rounded status pill with bold white text on its tone. */
export function Pill({ text, tone, onClick, title }: PillProps) {
  const cls = `inline-flex h-6 items-center whitespace-pre rounded-full px-3 text-xs font-bold tracking-wide ${TONE_FILL[tone]}`;
  return onClick ? (
    <button type="button" title={title} onClick={onClick} className={`${cls} transition-opacity duration-150 hover:opacity-85`}>
      {text}
    </button>
  ) : (
    <span title={title} className={cls}>
      {text}
    </span>
  );
}
