// The Alerts page: where and how often zones report outliers.

import { Card } from "../components/Card";
import { SpikeMonitor } from "../panels/SpikeMonitor";
import { PageGrid, PANEL_BODY } from "./PageGrid";

export function AlertsPage() {
  return (
    <PageGrid className="grid-cols-1 grid-rows-[minmax(0,1fr)]">
      <Card id="spike" page="alerts" title="Spike monitor" bodyClassName={PANEL_BODY}>
        <SpikeMonitor />
      </Card>
    </PageGrid>
  );
}
