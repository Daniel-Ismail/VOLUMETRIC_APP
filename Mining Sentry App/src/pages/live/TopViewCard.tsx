// The belt from above: the colour bar with its controls, the height map, and the tracking of the
// load under it.

import type { TrackHead } from "../../backend/types";
import { Card } from "../../components/Card";
import type { Unit } from "../../lib/units";
import { ColourControls } from "../../panels/ColourControls";
import { Gauge } from "../../panels/dashboard/Gauge";
import { ColourBar, TopViewMap } from "../../panels/TopView";
import { warningOf } from "../../panels/sensors";
import { gaugeFromTrack, trackLimitsText } from "../../panels/trackGauge";
import { useApp } from "../../state/store";

/** The tracking gauge and, under it, the tracking's text with the swing and the limits. */
function Tracking({ track }: { track: TrackHead }) {
  const unit = useApp((s) => (s.settings?.units ?? s.snapshot?.unit ?? "mm") as Unit);
  const bad = track.state === "wander" || track.state === "wobble";
  return (
    <div className="flex shrink-0 flex-col gap-1">
      <Gauge gauge={gaugeFromTrack(track)} label="Belt tracking" compact />
      <p className={`text-xs ${bad ? "text-bad" : "text-muted"}`}>
        {`${track.text} · ${trackLimitsText(track, unit)}`}
      </p>
    </div>
  );
}

export function TopViewCard({ className = "" }: { className?: string }) {
  const track = useApp((s) => s.snapshot?.track);
  const active = useApp((s) => s.snapshot?.warnings.active);
  return (
    <Card
      id="topview"
      page="live"
      title="From above"
      warning={warningOf(active ?? [], ["wander", "wobble"])}
      className={`gap-1! py-1.5! ${className}`}
      bodyClassName="gap-1!"
    >
      <ColourBar />
      <ColourControls />
      {/* The map keeps a height of its own when the gauge under it leaves little room. */}
      <div className="flex min-h-16 flex-1 flex-col short:min-h-12">
        <TopViewMap />
      </div>
      {track && <Tracking track={track} />}
    </Card>
  );
}
