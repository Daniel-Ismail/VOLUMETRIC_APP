// The grid a page lays its cards in. Every row and column is explicit, so a maximised card can
// span them all.

import type { CSSProperties, ReactNode } from "react";

/** The body of a card that holds a panel: it scrolls, and the panel's own margin is taken back. */
export const PANEL_BODY = "-mx-2 -mb-2 overflow-auto";

export interface PageGridProps {
  /** Gives the columns and rows. */
  className?: string;
  /** The custom properties `className` reads. */
  style?: Record<`--${string}`, number>;
  children: ReactNode;
}

export function PageGrid({ className = "", style, children }: PageGridProps) {
  return <div style={style as CSSProperties} className={`grid h-full gap-4 ${className}`}>{children}</div>;
}
