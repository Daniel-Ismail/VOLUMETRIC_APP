// The serial console: the last lines as the board sends them.

import { useState } from "react";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { useApp } from "../../state/store";
import { ConsoleLines } from "./ConsoleLines";

/** The console before any line has arrived. */
const WAITING = "waiting for serial data…";
/** At most this many lines are shown. */
const MAX_LINES = 400;
const NONE: string[] = [];

export function ConsoleCard({ className = "" }: { className?: string }) {
  const arrived = useApp((s) => s.snapshot?.raw_lines ?? NONE);
  /** The lines at the moment the console was paused. */
  const [frozen, setFrozen] = useState<string[] | null>(null);
  const lines = (frozen ?? arrived).slice(-MAX_LINES);
  const paused = frozen !== null;
  return (
    <Card
      id="console"
      page="sensors"
      title="Serial console"
      subtitle={`${lines.length} ${lines.length === 1 ? "line" : "lines"}`}
      className={`py-2 ${className}`}
      actions={
        <>
          <Button
            variant="quiet"
            title="The distances of every sensor side by side"
            className="px-1! text-accent!"
            onClick={() => useApp.getState().openSheet("raw")}
          >
            Raw values
          </Button>
          <Button
            aria-label="Pause console"
            pressed={paused}
            onClick={() => setFrozen(paused ? null : arrived)}
          >
            Pause
          </Button>
        </>
      }
    >
      <ConsoleLines
        label="serial console"
        lines={lines.length ? lines : [WAITING]}
        follow={!paused}
        quiet
        className="min-h-0 flex-1 text-sm"
      />
    </Card>
  );
}
