// The Data page.

import { Card } from "../components/Card";
import { PageGrid } from "./PageGrid";

export function DataPage() {
  return (
    <PageGrid className="grid-cols-1 grid-rows-[minmax(0,1fr)]">
      <Card id="data" page="data" title="Data">
        <p className="text-base text-muted">Coming with the data grid</p>
      </Card>
    </PageGrid>
  );
}
