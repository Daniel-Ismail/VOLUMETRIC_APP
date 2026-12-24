// The Settings page.

import { Card } from "../components/Card";
import { Settings } from "../panels/Settings";
import { PageGrid, PANEL_BODY } from "./PageGrid";

export function SettingsPage() {
  return (
    <PageGrid className="grid-cols-1 grid-rows-[minmax(0,1fr)]">
      <Card id="settings" page="settings" title="Settings" bodyClassName={PANEL_BODY}>
        <Settings />
      </Card>
    </PageGrid>
  );
}
