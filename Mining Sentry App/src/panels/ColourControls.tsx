// The colour controls of the top view on one line: the ends of the colour range, AUTO, the palette
// and the button that takes the load's place as the centre.

import { backend } from "../backend";
import { Button } from "../components/Button";
import { Select } from "../components/Select";
import { PALETTE_NAMES, PALETTE_ORDER } from "../lib/palette";
import { usePending } from "../lib/usePending";
import { ERROR_MS } from "../shell/actions";
import { useApp } from "../state/store";
import { sendSettings } from "./sendSettings";
import { RangeControls } from "./TopView";

/** The palettes by name; the one that follows the theme has a shorter name, for the room on the line. */
const PALETTES = PALETTE_ORDER.map((p) => ({ value: p, label: p === "AUTO" ? "By theme" : PALETTE_NAMES[p] }));

/** Takes the load's place now as the centre; the app reports it in the status line. */
function setCentre(): Promise<void> {
  return backend()
    .invoke("set_centre")
    .then(() => {})
    .catch((err: unknown) => {
      useApp.getState().pushToast(String(err), "bad", ERROR_MS);
    });
}

export function ColourControls() {
  const palette = useApp((s) => s.settings?.palette);
  // Each control takes no second click until the app has answered.
  const [pending, run] = usePending<"palette" | "auto" | "centre">();
  if (!palette) return null;
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <div className="shrink-0">
        <RangeControls
          inline
          autoPending={pending.has("auto")}
          onAuto={(patch) => void run("auto", () => sendSettings(patch))}
        />
      </div>
      <Select
        aria-label="Palette"
        value={palette}
        options={PALETTES}
        disabled={pending.has("palette")}
        onChange={(value) => void run("palette", () => sendSettings({ palette: value }))}
        className="min-w-0 [&>select]:px-1 [&>select]:text-xs"
      />
      <Button className="ml-auto px-2!" disabled={pending.has("centre")} onClick={() => void run("centre", setCentre)}>
        Set centre
      </Button>
    </div>
  );
}
