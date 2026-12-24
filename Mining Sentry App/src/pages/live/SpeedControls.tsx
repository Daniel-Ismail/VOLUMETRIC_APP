// The belt speed and where it comes from, the time base of speeds and flows, and the density
// of the material.

import type { Settings } from "../../backend/types";
import { ChoiceRow } from "../../components/ChoiceRow";
import { NumberField } from "../../components/NumberField";
import { fmtPlain } from "../../lib/format";
import { fromDisplaySpeed, speedLabel, speedText, UNITS } from "../../lib/units";
import { usePending } from "../../lib/usePending";
import { sendSettings } from "../../panels/sendSettings";
import { useApp } from "../../state/store";

/** Fastest belt speed accepted (mm/s). */
const SPEED_MAX_MMS = 50000;
/** Densest material accepted (kg/m³). */
const DENSITY_MAX_KGM3 = 30000;
/** How long a message about these controls stays (ms), as the viewer's footer. */
const FLASH_MS = 5000;

type SpeedMode = Settings["speed_mode"];
const MODES = [
  { value: "manual", label: "MANUAL" },
  { value: "board", label: "BOARD" },
  { value: "sensors", label: "SENSORS" },
] as const;
const TIME_BASES = [
  { value: "min", label: "PER MIN" },
  { value: "h", label: "PER HOUR" },
] as const;

/**
 * The speed box outside MANUAL: it shows the reading of the speed source and takes no typing;
 * ENTER says so.
 */
function SpeedReading({ label, text, mode }: { label: string; text: string; mode: Exclude<SpeedMode, "manual"> }) {
  const flash =
    `${mode.toUpperCase()}: the box shows the ${mode === "board" ? "board" : "measured"} speed  ·  ` +
    "switch to MANUAL to type one";
  return (
    <label className="inline-flex w-32 flex-col gap-1">
      <span className="whitespace-pre text-xs font-semibold tracking-wide text-muted">{label}</span>
      <input
        type="text"
        readOnly
        value={text}
        onKeyDown={(e) => {
          if (e.key === "Enter") useApp.getState().pushToast(flash, "muted", FLASH_MS);
        }}
        className="num min-h-8 w-full min-w-0 rounded-sm border border-line bg-panel px-2 text-sm text-muted outline-none focus:border-accent"
      />
    </label>
  );
}

/** What stands over each control: in capitals as the viewer writes them, or as a sentence starts. */
const CAPTIONS = {
  capitals: { source: "SPEED SOURCE", speed: "BELT SPEED ", density: "DENSITY ", base: "TIME BASE" },
  sentence: { source: "Speed source", speed: "Belt speed", density: "Density", base: "Time base" },
} as const;

export function SpeedControls({ captions = "capitals" }: { captions?: keyof typeof CAPTIONS }) {
  const settings = useApp((s) => s.settings);
  const used = useApp((s) => s.snapshot?.speed.used_mms ?? 0);
  // The buttons take no second click until the settings are back.
  const [pending, run] = usePending<"speed_mode" | "time_base">();
  if (!settings) {
    return <p className="p-2 text-xs font-semibold tracking-wide text-muted">WAITING FOR DATA</p>;
  }

  const { units: u, time_base: tb, speed_mode: mode, speed, density } = settings;
  const spec = UNITS[u];
  const caption = CAPTIONS[captions];
  const speedName = `${caption.speed} (${speedLabel(u, tb)})`;

  function commitSpeed(v: number | null, waiting: boolean) {
    const mms = v === null ? 0 : fromDisplaySpeed(v, u, tb);
    if (!(Number.isFinite(mms) && mms >= 0 && mms <= SPEED_MAX_MMS) || (mms === speed && !waiting)) return false;
    return sendSettings({ speed: mms });
  }

  function commitDensity(v: number | null, waiting: boolean) {
    const kgm3 = v === null ? null : v * spec.dens[1];
    if (kgm3 !== null && !(Number.isFinite(kgm3) && kgm3 > 0 && kgm3 <= DENSITY_MAX_KGM3)) return false;
    if (kgm3 === density && !waiting) return false;
    return sendSettings({ density: kgm3 });
  }

  return (
    <div className="flex flex-col gap-3 p-1">
      <ChoiceRow
        label={caption.source}
        value={mode}
        options={MODES}
        disabled={pending.has("speed_mode")}
        onChange={(speed_mode) => void run("speed_mode", () => sendSettings({ speed_mode }))}
      />
      <div className="flex flex-wrap items-end gap-2">
        {mode === "manual" ? (
          <NumberField
            label={speedName}
            value={speed > 0 ? speed : null}
            format={(mms) => speedText(mms, u, tb)}
            allowEmpty
            onCommit={commitSpeed}
            className="w-32"
          />
        ) : (
          <SpeedReading label={speedName} text={speedText(used, u, tb)} mode={mode} />
        )}
        <NumberField
          label={`${caption.density} (${spec.dens[0]})`}
          value={density}
          format={(kgm3) => fmtPlain(kgm3 / spec.dens[1])}
          allowEmpty
          onCommit={commitDensity}
          className="w-32"
        />
      </div>
      <ChoiceRow
        label={caption.base}
        value={tb}
        options={TIME_BASES}
        disabled={pending.has("time_base")}
        onChange={(time_base) => void run("time_base", () => sendSettings({ time_base }))}
      />
    </div>
  );
}
