import type { ReactNode } from "react";

/** A line of facts: its name, its text (a dash until known) and what can be done with it. */
export function Fact({ name, text, children }: { name: string; text: string | null; children?: ReactNode }) {
  return (
    <div className="grid min-h-8 grid-cols-[88px_minmax(0,1fr)_auto] items-center gap-2">
      <span className="text-xs font-semibold tracking-wide text-muted">{name}</span>
      <span className="num truncate text-sm text-ink" title={text ?? undefined}>{text ?? "—"}</span>
      {children}
    </div>
  );
}
