// The outlier filter on the Sensors page: its switch in the title row, its controls below.

import { Card } from "../../components/Card";
import { Waiting } from "../../components/Waiting";
import { useApp } from "../../state/store";
import { FilterControls, FilterSwitch } from "./FilterControls";

export function FilterCard({ className = "" }: { className?: string }) {
  const snap = useApp((s) => s.snapshot);
  return (
    <Card
      id="filter"
      page="sensors"
      title="Outlier filter"
      className={`py-2 ${className}`}
      bodyClassName="overflow-auto gap-1!"
      actions={snap && <FilterSwitch on={snap.filter.on} />}
    >
      {snap ? <FilterControls snap={snap} /> : <Waiting />}
    </Card>
  );
}
