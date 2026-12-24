// What is counted now and with which settings.

import type { DashboardData } from "../../backend/types";
import { Card } from "../../components/Card";
import { TONE_TEXT } from "../../components/tone";
import { sentenceCase } from "../../lib/format";

export function StatusCard({ status, className = "" }: { status?: DashboardData["status"]; className?: string }) {
  return (
    <Card id="status" page="history" title="Status" className={className} bodyClassName="overflow-auto">
      {status && (
        <>
          <p className={`whitespace-pre-wrap text-sm font-semibold ${TONE_TEXT[status.state[1]]}`}>{status.state[0]}</p>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 text-sm">
            {status.rows.map(([key, text]) => (
              <div key={key} className="contents">
                <dt className="text-muted">{sentenceCase(key)}</dt>
                <dd title={text} className="truncate whitespace-pre text-ink">{text}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </Card>
  );
}
