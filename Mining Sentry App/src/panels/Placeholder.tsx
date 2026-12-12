import type { IDockviewPanelProps } from "dockview-react";

/** Stands in for a panel whose contents are not built yet: its title, centred. */
export function Placeholder({ api }: IDockviewPanelProps) {
  return (
    <div className="flex h-full items-center justify-center text-xs font-semibold tracking-wide text-muted">
      {api.title}
    </div>
  );
}
