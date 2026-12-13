import { useId, type ReactNode } from "react";
import type { Tone } from "../backend/types";
import { TONE_BORDER, TONE_TEXT } from "./tone";

export interface CardProps {
  title: string;
  /** Text right of the title (a rate, a subtitle). */
  aside?: ReactNode;
  /** The warning that belongs to this card, shown under its title while in force. */
  warning?: { text: string; tone: Tone } | null;
  children?: ReactNode;
  className?: string;
}

/** A titled block inside a panel. */
export function Card({ title, aside, warning, children, className = "" }: CardProps) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className={`flex flex-col gap-2 rounded-md border p-3 ${
        warning ? TONE_BORDER[warning.tone] : "border-line"
      } bg-raised ${className}`}
    >
      <header className="flex items-baseline justify-between gap-2">
        <h3 id={titleId} className="text-xs font-bold tracking-wide text-ink">{title}</h3>
        {aside && <span className="text-xs text-muted">{aside}</span>}
      </header>
      {warning && (
        <p role="status" className={`whitespace-pre text-xs font-semibold ${TONE_TEXT[warning.tone]}`}>
          {warning.text}
        </p>
      )}
      {children}
    </section>
  );
}
