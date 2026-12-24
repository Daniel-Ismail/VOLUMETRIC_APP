// The Sensors page: the raw figures of every sensor, its tare and the outlier filter.

import { Card } from "../components/Card";
import { Filter } from "../panels/Filter";
import { RawData } from "../panels/RawData";
import { Tare } from "../panels/Tare";
import { PageGrid, PANEL_BODY } from "./PageGrid";

export function SensorsPage() {
  return (
    <PageGrid className="grid-cols-[minmax(0,2fr)_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card id="raw" page="sensors" title="Raw data" className="col-span-2" bodyClassName={PANEL_BODY}>
        <RawData />
      </Card>
      <Card id="tare" page="sensors" title="Tare" bodyClassName={PANEL_BODY}>
        <Tare />
      </Card>
      <Card id="filter" page="sensors" title="Outlier filter" bodyClassName={PANEL_BODY}>
        <Filter />
      </Card>
    </PageGrid>
  );
}
