// ADJUST: the controls of the view, the filter, the belt and the units in one place, opened by A
// or from the 3D card.

import type { ReactNode } from "react";
import { Section } from "../components/Section";
import { Waiting } from "../components/Waiting";
import { FilterControls, FilterSwitch } from "../pages/sensors/FilterControls";
import { GeometryFields } from "../pages/settings/GeometryFields";
import { UnitsFields } from "../pages/settings/UnitsFields";
import { ColourControls } from "../panels/ColourControls";
import { Sheet } from "../shell/Sheet";
import { useApp } from "../state/store";

function Part({ title, children }: { title: string; children: ReactNode }) {
  return <Section title={title} className="shrink-0 gap-2!">{children}</Section>;
}

function Controls() {
  const snap = useApp((s) => s.snapshot);
  const settings = useApp((s) => s.settings);
  if (!snap || !settings) return <Waiting />;
  return (
    <div className="flex flex-col gap-6 p-2">
      <Part title="Colour">
        <ColourControls />
      </Part>
      <Part title="Filter">
        <div>
          <FilterSwitch on={snap.filter.on} />
        </div>
        <FilterControls snap={snap} />
      </Part>
      <Part title="Belt">
        <GeometryFields settings={settings} />
      </Part>
      <Part title="Display">
        <UnitsFields settings={settings} />
      </Part>
    </div>
  );
}

export function AdjustSheet() {
  return (
    <Sheet id="adjust" title="Adjust" width={560}>
      <Controls />
    </Sheet>
  );
}
