// The belt from above: the height map with the tracking of the load, and a menu with the
// palette, the colour range and the centre.

import { backend } from "../../backend";
import type { Tone, TrackHead } from "../../backend/types";
import { Card } from "../../components/Card";
import { Chip } from "../../components/Chip";
import { Menu, MenuItem } from "../../components/Menu";
import { PALETTE_ORDER, type PaletteSetting } from "../../lib/palette";
import { usePending } from "../../lib/usePending";
import { sendSettings } from "../../panels/sendSettings";
import { ColourBar, RangeControls, TopViewMap } from "../../panels/TopView";
import { ERROR_MS } from "../../shell/actions";
import { useApp } from "../../state/store";

const PALETTE_NAMES: Record<PaletteSetting, string> = {
  THERMAL: "THERMAL",
  CLASSIC: "CLASSIC",
  BLUE: "BLUE",
  AUTO: "Auto (by theme)",
};

function trackTone({ state, text }: TrackHead): Tone {
  if (state === "wander" || state === "wobble") return "bad";
  return text === "centred" ? "ok" : "muted";
}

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

export function TopViewCard({ className = "" }: { className?: string }) {
  const track = useApp((s) => s.snapshot?.track);
  return (
    <Card
      id="topview"
      page="live"
      title="From above"
      className={`short:gap-1 short:py-2 ${className}`}
      actions={
        <>
          {track && <Chip text={track.text} tone={trackTone(track)} />}
          <ViewMenu />
        </>
      }
    >
      <ColourBar />
      <TopViewMap />
    </Card>
  );
}
