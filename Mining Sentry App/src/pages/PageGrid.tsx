// The grid a page lays its cards in. Every row and column is explicit, so a maximised card can
// span them all.

import type { ReactNode } from "react";

/** The body of a card that holds a panel: it scrolls, and the panel's own margin is taken back. */
export const PANEL_BODY = "-mx-2 -mb-2 overflow-auto";

/** `className` gives the columns and rows. */
export function PageGrid({ className = "", children }: { className?: string; children: ReactNode }) {
  return <div className={`grid h-full gap-4 ${className}`}>{children}</div>;
}
