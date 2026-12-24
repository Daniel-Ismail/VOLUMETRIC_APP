// The seven figures of the belt: the flow, the volumes counted, the speed and the load centre.

import type { DashboardTile } from "../../backend/types";
import { Card } from "../../components/Card";
import { Figure } from "../../components/Figure";
import { TONE_TEXT } from "../../components/tone";
import { sentenceCase } from "../../lib/format";

const NAMES = ["FLOW NOW", "THIS HOUR", "TODAY", "TOTAL", "BELT SPEED", "DIRECTION", "LOAD CENTRE"];
/** The figures before the first answer. */
const EMPTY: DashboardTile[] = NAMES.map((name) => ({
  name, value: "—", unit: "", tone: "ink", sub: "", sub_tone: "muted",
}));

export function KeyFigures({ tiles = EMPTY, className = "" }: { tiles?: DashboardTile[]; className?: string }) {
  return (
    <Card id="tiles" page="history" title="Key figures" className={className}>
      <div className="grid grid-cols-7 divide-x divide-line-soft">
        {tiles.map((t) => (
          <div key={t.name} className="min-w-0 px-2 first:pl-0 last:pr-0">
            <Figure compact caption={sentenceCase(t.name)} value={t.value} unit={t.unit} tone={t.tone}>
              <p title={t.sub} className={`min-h-4 truncate whitespace-pre text-xs ${TONE_TEXT[t.sub_tone]}`}>{t.sub}</p>
            </Figure>
          </div>
        ))}
      </div>
    </Card>
  );
}
