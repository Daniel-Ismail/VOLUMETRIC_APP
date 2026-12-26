// In which units figures are shown, the time base of speeds and flows, and how many frames the
// averaged raw view takes.

import type { Settings } from "../../backend/types";
import { ChoiceRow } from "../../components/ChoiceRow";
import { Select } from "../../components/Select";
import { save } from "../../lib/save";
import { TIME_BASE_CHOICES, UNIT_ORDER } from "../../lib/units";
import { usePending } from "../../lib/usePending";
import { SamplesField } from "../sensors/SamplesField";

const UNIT_CHOICES = UNIT_ORDER.map((u) => ({ value: u, label: u }));

export function UnitsFields({ settings, timeBase = true }: {
  settings: Settings;
  /** False where the time base already stands beside the belt speed. */
  timeBase?: boolean;
}) {
  // Each choice takes no second click until the settings are back.
  const [pending, run] = usePending<"units" | "time_base">();
  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
      <Select
        label="Units"
        value={settings.units}
        options={UNIT_CHOICES}
        disabled={pending.has("units")}
        onChange={(units) => void run("units", () => save({ units }))}
        className="w-32"
      />
      {timeBase && (
        <ChoiceRow
          label="Time base"
          value={settings.time_base}
          options={TIME_BASE_CHOICES}
          disabled={pending.has("time_base")}
          onChange={(time_base) => void run("time_base", () => save({ time_base }))}
        />
      )}
      <SamplesField label="Samples" samples={settings.avg_samples} className="w-16" />
    </div>
  );
}
