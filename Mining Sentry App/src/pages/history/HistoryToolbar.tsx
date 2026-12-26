// What stands over the History page: the range shown, what the page says about it, and the
// commands of the counted volume.

import { Button } from "../../components/Button";
import { usePending } from "../../lib/usePending";
import { runAndTell } from "../../shell/actions";
import { OpenInWindow } from "../../shell/OpenInWindow";
import { useApp, type HistoryRange } from "../../state/store";
import { RESET_TOTAL } from "../live/resetTotal";

const RANGES: readonly (readonly [HistoryRange, string])[] = [
  ["hour", "Hour"],
  ["day", "Day"],
  ["week", "Week"],
  ["month", "Month"],
];

export function HistoryToolbar({ subtitle = "" }: { subtitle?: string }) {
  const range = useApp((s) => s.historyRange);
  const [pending, run] = usePending<"centre" | "export">();
  return (
    <div className="flex shrink-0 items-center gap-4">
      {/* Its edge is an outline over the buttons, so that both are 32 px tall. */}
      <div
        role="group"
        aria-label="Range"
        className="flex overflow-hidden rounded-sm bg-surface outline -outline-offset-1 outline-control-line"
      >
        {RANGES.map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={key === range}
            onClick={() => useApp.getState().setHistoryRange(key)}
            className={`min-h-8 border-l border-line px-4 text-sm font-semibold transition-colors duration-150 first:border-l-0 focus-visible:-outline-offset-2 ${
              key === range ? "bg-accent-soft text-accent" : "text-ink-2 hover:bg-line-soft"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <p title={subtitle} className="min-w-0 flex-1 truncate text-xs text-muted">{subtitle}</p>
      <div className="flex shrink-0 gap-2">
        <OpenInWindow page="history" />
        <Button onClick={() => useApp.getState().confirm(RESET_TOTAL)}>Reset total</Button>
        {/* The reply may also be that nothing lies on the belt: it takes no tone. */}
        <Button disabled={pending.has("centre")} onClick={() => void run("centre", () => runAndTell("set_centre", "ink"))}>
          Set centre
        </Button>
        <Button
          variant="primary"
          disabled={pending.has("export")}
          onClick={() => void run("export", () => runAndTell("export_volume_csv", "ok"))}
        >
          Export volume CSV
        </Button>
      </div>
    </div>
  );
}
