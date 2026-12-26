// The last three events on one line.

import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { clockText } from "../../lib/format";
import { useApp } from "../../state/store";

const SHOWN = 3;

export function RecentCard({ className = "" }: { className?: string }) {
  const events = useApp((s) => s.snapshot?.events_recent) ?? [];
  return (
    <Card
      id="recent"
      page="live"
      title="Recent"
      className={`py-1 short:py-0 ${className}`}
      subtitle={
        events.length === 0 ? (
          "No events yet"
        ) : (
          <span role="list" className="flex gap-4 text-sm">
            {events.filter((_, i) => i < SHOWN).map((e, i) => (
              <span key={`${e.t_ms} ${i}`} role="listitem" title={e.text} className="min-w-0 truncate">
                <span className="num font-semibold text-ink">{clockText(e.t_ms)}</span> {e.text}
              </span>
            ))}
          </span>
        )
      }
      actions={
        <Button variant="quiet" className="text-accent!" onClick={() => useApp.getState().setPage("alerts")}>
          All events
        </Button>
      }
    />
  );
}
