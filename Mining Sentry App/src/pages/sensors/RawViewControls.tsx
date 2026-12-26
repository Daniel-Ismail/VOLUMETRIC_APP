// Which distances the raw view shows, RAW or AVG, and how many frames AVG takes: the same for every sensor.

import type { Settings } from "../../backend/types";
import { ChoiceRow } from "../../components/ChoiceRow";
import { save } from "../../lib/save";
import { usePending } from "../../lib/usePending";
import { SamplesField } from "./SamplesField";

const VIEWS = [
  { value: "raw", label: "RAW" },
  { value: "avg", label: "AVG" },
] as const;

export function RawViewControls({ settings }: { settings: Settings }) {
  const [pending, run] = usePending<"raw_view">();
  return (
    <div className="flex flex-wrap items-end gap-2">
      <ChoiceRow
        label="View"
        value={settings.raw_view}
        options={VIEWS}
        disabled={pending.has("raw_view")}
        onChange={(raw_view) => void run("raw_view", () => save({ raw_view }))}
      />
      <SamplesField label="Samples" samples={settings.avg_samples} className="w-16" />
    </div>
  );
}
