// The History page: the volume over the last hour, day, week and month.

import { Card } from "../components/Card";
import { Dashboard } from "../panels/Dashboard";
import { PageGrid, PANEL_BODY } from "./PageGrid";

export function HistoryPage() {
  return (
    <PageGrid className="grid-cols-1 grid-rows-[minmax(0,1fr)]">
      <Card id="dashboard" page="history" title="Belt dashboard" bodyClassName={PANEL_BODY}>
        <Dashboard />
      </Card>
    </PageGrid>
  );
}
