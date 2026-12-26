// The warnings in force now, each in its tone with the time it began.

import { CircleCheck } from "lucide-react";
import type { Warning } from "../../backend/types";
import { Card } from "../../components/Card";
import { TONE_BORDER, TONE_FILL, TONE_TEXT } from "../../components/tone";
import { Waiting } from "../../components/Waiting";
import { clockText } from "../../lib/format";
import { sensorColor } from "../../panels/sensors";
import { OpenInWindow } from "../../shell/OpenInWindow";
import { useApp } from "../../state/store";
import { newestFirst, sensorOf } from "./warnings";

function Item({ warning: { key, text, tone, since_ms } }: { warning: Warning }) {
  const theme = useApp((s) => s.resolvedTheme);
  const sensor = sensorOf(key);
  return (
    <li
      role="listitem"
      className={`flex min-h-10 max-w-full items-center gap-2 rounded-md border px-3 py-2 ${TONE_BORDER[tone]} ${TONE_FILL[tone]}`}
    >
      {sensor !== null && (
        <span
          data-sensor
          aria-hidden="true"
          className="size-2.5 shrink-0 rounded-sm"
          style={{ background: sensorColor(sensor, theme) }}
        />
      )}
      <span className="min-w-0 whitespace-pre-wrap text-sm font-semibold">{text}</span>
      <span className="ml-2 shrink-0 text-xs">
        since <span className="num">{clockText(since_ms)}</span>
      </span>
    </li>
  );
}

export function ActiveWarnings({ className = "" }: { className?: string }) {
  const active = useApp((s) => s.snapshot?.warnings.active);
  return (
    <Card
      id="active"
      page="alerts"
      title="Warnings now"
      actions={<OpenInWindow page="alerts" />}
      className={className}
      bodyClassName="overflow-auto"
    >
      {active === undefined ? (
        <Waiting />
      ) : active.length === 0 ? (
        <p className={`flex min-h-10 items-center gap-2 text-sm font-semibold ${TONE_TEXT.ok}`}>
          <CircleCheck size={16} strokeWidth={1.7} aria-hidden="true" />
          No warnings
        </p>
      ) : (
        <ul role="list" className="flex flex-wrap gap-2">
          {newestFirst(active).map((w) => <Item key={w.key} warning={w} />)}
        </ul>
      )}
    </Card>
  );
}
