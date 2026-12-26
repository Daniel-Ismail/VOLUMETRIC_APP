// The belt from above: the height map, the tracking of the load under it, and a menu with the
// palette, the colour range and the centre.

import { backend } from "../../backend";
import type { TrackHead } from "../../backend/types";
import { Card } from "../../components/Card";
import { Menu, MenuItem } from "../../components/Menu";
import { PALETTE_NAMES, PALETTE_ORDER } from "../../lib/palette";
import type { Unit } from "../../lib/units";
import { usePending } from "../../lib/usePending";
import { Gauge } from "../../panels/dashboard/Gauge";
import { sendSettings } from "../../panels/sendSettings";
import { ColourBar, RangeControls, TopViewMap } from "../../panels/TopView";
import { warningOf } from "../../panels/sensors";
import { gaugeFromTrack, trackLimitsText } from "../../panels/trackGauge";
import { ERROR_MS } from "../../shell/actions";
import { useApp } from "../../state/store";

/** Takes the load's place now as the centre; the app reports it in the status line. */
function setCentre(): Promise<void> {
  return backend()
    .invoke("set_centre")
    .then(() => {})
    .catch((err: unknown) => {
      useApp.getState().pushToast(String(err), "bad", ERROR_MS);
    });
}

function ViewMenu() {
  const setting = useApp((s) => s.snapshot?.palette ?? s.settings?.palette ?? "AUTO");
  // Kept here, where the menu's closing does not end it: no second choice until the app has answered.
  const [pending, run] = usePending<"palette" | "auto" | "centre">();
  return (
    <Menu label="View">
      {PALETTE_ORDER.map((palette) => (
        <MenuItem
          key={palette}
          checked={palette === setting}
          disabled={pending.has("palette")}
          onSelect={() => void run("palette", () => sendSettings({ palette }))}
        >
          {PALETTE_NAMES[palette]}
        </MenuItem>
      ))}
      <div className="border-y border-line-soft px-2 py-2">
        <RangeControls
          autoPending={pending.has("auto")}
          onAuto={(patch) => void run("auto", () => sendSettings(patch))}
        />
      </div>
      <MenuItem disabled={pending.has("centre")} onSelect={() => void run("centre", setCentre)}>
        Set centre
      </MenuItem>
    </Menu>
  );
}

/** The tracking gauge and, under it, the tracking's text with the swing and the limits. */
function Tracking({ track }: { track: TrackHead }) {
  const unit = useApp((s) => (s.settings?.units ?? s.snapshot?.unit ?? "mm") as Unit);
  const bad = track.state === "wander" || track.state === "wobble";
  return (
    <div className="flex shrink-0 flex-col gap-1">
      <Gauge gauge={gaugeFromTrack(track)} label="Belt tracking" />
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
      className={`short:gap-1 short:py-2 ${className}`}
      actions={<ViewMenu />}
    >
      <ColourBar />
      {/* The map keeps a height of its own when the gauge under it leaves little room. */}
      <div className="flex min-h-16 flex-1 flex-col">
        <TopViewMap />
      </div>
      {track && <Tracking track={track} />}
    </Card>
  );
}
