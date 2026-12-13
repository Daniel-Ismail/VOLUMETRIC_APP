// A titled block of a panel: a bold title with its subtitle beside it, then its content.

import type { ReactNode } from "react";

/** A title with its subtitle to the right (under it when there is no room), spaces kept. */
function Heading({ title, sub }: { title: string; sub?: string }) {
  return (
    <h3 className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs">
      <span className="shrink-0 font-bold tracking-wide text-ink">{title}</span>
      {sub && <span className="overflow-hidden whitespace-pre text-muted">{sub}</span>}
    </h3>
  );
}

/** A block named by its title, with an optional note at its bottom right. */
export function Section({ title, sub, aside, children, className = "" }: {
  title: string;
  sub?: string;
  aside?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={title} className={`flex min-h-0 min-w-0 flex-col gap-1 ${className}`}>
      <Heading title={title} sub={sub} />
      {children}
      {aside && <span className="self-end text-xs text-muted">{aside}</span>}
    </section>
  );
}
