// How figures and pictures are shown: the theme, the units, the palette and its range, the raw
// view, and the name of the site.

import { useEffect, useState } from "react";
import type { Settings } from "../../backend/types";
import { Card } from "../../components/Card";
import { ChoiceRow } from "../../components/ChoiceRow";
import { FIELD_CLASS } from "../../components/NumberField";
import { Select } from "../../components/Select";
import { Waiting } from "../../components/Waiting";
import { PALETTE_NAMES, PALETTE_ORDER } from "../../lib/palette";
import { UNIT_ORDER } from "../../lib/units";
import { usePending } from "../../lib/usePending";
import { RangeControls } from "../../panels/TopView";
import { useApp } from "../../state/store";
import { SamplesField } from "../sensors/SamplesField";
import { save } from "../../lib/save";

const THEMES = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "Follow Windows" },
] as const;
const UNIT_CHOICES = UNIT_ORDER.map((u) => ({ value: u, label: u }));
const PALETTES = PALETTE_ORDER.map((p) => ({ value: p, label: PALETTE_NAMES[p] }));
const VIEWS = [
  { value: "raw", label: "RAW" },
  { value: "avg", label: "AVG" },
] as const;

/** The most characters a site name keeps. */
const SITE_NAME_MAX = 64;

/** The name shown in the title bar, saved on ENTER or on leaving the field. */
function SiteName({ stored }: { stored: string }) {
  const [text, setText] = useState(stored);
  useEffect(() => setText(stored), [stored]);

  async function commit() {
    if (text.trim() !== stored) await save({ site_name: text.trim() });
    setText(useApp.getState().settings?.site_name ?? stored);
  }

  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-semibold tracking-wide text-muted">Site name</span>
      <input
        type="text"
        value={text}
        maxLength={SITE_NAME_MAX}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === "Enter") void commit();
          if (e.key === "Escape") setText(stored);
        }}
        className={`${FIELD_CLASS} w-full max-w-80 font-sans!`}
      />
    </label>
  );
}

function Controls({ settings }: { settings: Settings }) {
  // Each control takes no second click until the settings are back.
  const [pending, run] = usePending<keyof Settings>();
  const write = <K extends "theme" | "units" | "palette" | "raw_view">(key: K) => (value: Settings[K]) =>
    void run(key, () => save({ [key]: value }));
  return (
    <>
      <ChoiceRow
        label="Theme"
        value={settings.theme}
        options={THEMES}
        disabled={pending.has("theme")}
        onChange={write("theme")}
      />
      <Select
        label="Units"
        value={settings.units}
        options={UNIT_CHOICES}
        disabled={pending.has("units")}
        onChange={write("units")}
        className="w-32"
      />
      <ChoiceRow
        label="Palette"
        value={settings.palette}
        options={PALETTES}
        disabled={pending.has("palette")}
        onChange={write("palette")}
      />
      <RangeControls
        autoPending={pending.has("range_auto")}
        onAuto={(patch) => void run("range_auto", () => save(patch))}
      />
      <div className="flex flex-wrap items-end gap-2">
        <ChoiceRow
          label="View"
          value={settings.raw_view}
          options={VIEWS}
          disabled={pending.has("raw_view")}
          onChange={write("raw_view")}
        />
        <SamplesField label="Samples" samples={settings.avg_samples} className="w-16" />
      </div>
      <SiteName stored={settings.site_name} />
    </>
  );
}

export function DisplayCard() {
  const settings = useApp((s) => s.settings);
  return (
    <Card id="display" title="Display" bodyClassName="gap-4!">
      {settings ? <Controls settings={settings} /> : <Waiting />}
    </Card>
  );
}
