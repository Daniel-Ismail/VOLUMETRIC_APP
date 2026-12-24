// One of several charts in a card: its title, then the chart in the room that is left.

import type { ReactNode } from "react";

/** The chart takes the room it is given and asks for none, so it never holds its card open. */
export function ChartBlock({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <section aria-label={title} className="flex min-h-0 min-w-0 flex-1 flex-col gap-1">
      <h4 className="flex min-w-0 items-baseline gap-2 text-xs">
        <span className="shrink-0 font-semibold text-ink">{title}</span>
        {sub && <span title={sub} className="min-w-0 truncate text-muted">{sub}</span>}
      </h4>
      <div className="relative min-h-0 flex-1">
        <div className="absolute inset-0 flex flex-col">{children}</div>
      </div>
    </section>
  );
}
