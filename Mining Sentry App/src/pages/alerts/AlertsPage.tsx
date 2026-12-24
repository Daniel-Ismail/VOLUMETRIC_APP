// The Alerts page: the warnings in force, the log of the past ones and the spike monitor.

import { useApp } from "../../state/store";
import { PageGrid } from "../PageGrid";
import { ActiveWarnings } from "./ActiveWarnings";
import { SpikeCards } from "./SpikeCards";
import { WarningLog } from "./WarningLog";

/** The rows: warnings, log beside the spike figures, maps, histograms, rate. The page scrolls. */
const GRID = "h-auto! grid-cols-[repeat(2,minmax(0,1fr))] grid-rows-[max-content_360px_288px_264px_240px]";
/** A maximised card has the page to itself. */
const ONE = "grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]";

export function AlertsPage() {
  const maximised = useApp((s) => s.maximised.alerts !== undefined);
  return (
    <PageGrid className={maximised ? ONE : GRID}>
      <ActiveWarnings className="col-span-full" />
      <WarningLog />
      <SpikeCards />
    </PageGrid>
  );
}
