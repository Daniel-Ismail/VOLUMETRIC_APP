import { useId, type ReactNode } from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import type { Tone } from "../backend/types";
import type { PageId } from "../shell/pages";
import { useApp } from "../state/store";
import { TONE_BORDER, TONE_TEXT } from "./tone";

export interface CardProps {
  /** With `page`: the card can be maximised, and is known by this id on its page. */
  id?: string;
  page?: PageId;
  /** What stands before the title: the colour of what the card is about. */
  mark?: ReactNode;
  title: string;
  /** Muted text beside the title. */
  subtitle?: ReactNode;
  /** What stands at the right of the title row. */
  actions?: ReactNode;
  /** The warning that belongs to this card, shown under its title while in force. */
  warning?: { text: string; tone: Tone } | null;
  children?: ReactNode;
  className?: string;
  bodyClassName?: string;
}

/**
 * A titled block. A card with `id` and `page` can fill its page: the page is a grid whose rows
 * and columns are all explicit, the maximised card spans them and the page's others are hidden.
 */
export function Card({
  id, page, mark, title, subtitle, actions, warning, children, className = "", bodyClassName = "",
}: CardProps) {
  const titleId = useId();
  const onPage = id !== undefined && page !== undefined;
  const open = useApp((s) => (onPage ? s.maximised[page] : undefined));
  const maximised = onPage && open === id;
  const hidden = onPage && open !== undefined && !maximised;
  const Icon = maximised ? Minimize2 : Maximize2;
  return (
    <section
      aria-labelledby={titleId}
      data-maximised={maximised ? "" : undefined}
      className={`min-h-0 min-w-0 flex-col gap-2 rounded-card border p-4 ${hidden ? "hidden" : "flex"} ${
        maximised ? "col-span-full! row-span-full!" : ""
      } ${warning ? TONE_BORDER[warning.tone] : "border-line"} bg-surface ${className}`}
    >
      <header className={`flex shrink-0 flex-wrap items-center gap-2 ${onPage ? "min-h-8" : ""}`}>
        {mark}
        <h3 id={titleId} className="text-sm font-semibold text-ink">{title}</h3>
        {/* A subtitle with room for fewer than 12 characters wraps onto a line that is not shown. */}
        {subtitle && (
          <span className="flex h-5 min-w-0 flex-1 flex-wrap overflow-hidden text-xs leading-5 text-muted">
            <span aria-hidden="true" className="h-5 w-0" />
            <span className="max-w-max min-w-0 grow basis-[12ch] truncate">{subtitle}</span>
          </span>
        )}
        {(actions || onPage) && (
          <div className="ml-auto flex items-center gap-2">
            {actions}
            {onPage && (
              <button
                type="button"
                aria-label={maximised ? "Restore" : `Maximise ${title}`}
                title={maximised ? "Restore" : "Maximise"}
                onClick={() => useApp.getState().setMaximised(page, maximised ? null : id)}
                className="flex h-8 w-8 items-center justify-center rounded-sm text-muted transition-colors duration-150 hover:bg-line-soft hover:text-ink"
              >
                <Icon size={16} strokeWidth={1.7} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </header>
      {warning && (
        <p role="status" className={`whitespace-pre-wrap text-xs font-semibold ${TONE_TEXT[warning.tone]}`}>
          {warning.text}
        </p>
      )}
      {children && <div className={`flex min-h-0 flex-1 flex-col gap-2 ${bodyClassName}`}>{children}</div>}
    </section>
  );
}
