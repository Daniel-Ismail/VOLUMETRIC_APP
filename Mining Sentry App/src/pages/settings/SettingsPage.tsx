// The Settings page: the belt, how figures are shown, where the data is kept, the connection and
// what this build is. Every change applies at once and is written to the settings file.

import { Card } from "../../components/Card";
import { ConnectionControls } from "../../sheets/ConnectionControls";
import { PageGrid } from "../PageGrid";
import { AboutCard } from "./AboutCard";
import { BeltCard } from "./BeltCard";
import { DataCard } from "./DataCard";
import { DisplayCard } from "./DisplayCard";

const COLUMN = "flex min-w-0 flex-col gap-4";

export function SettingsPage() {
  return (
    <PageGrid className="h-auto! grid-cols-2 items-start">
      <div className={COLUMN}>
        <BeltCard />
        <DataCard />
        <AboutCard />
      </div>
      <div className={COLUMN}>
        <DisplayCard />
        <Card id="connection" title="Connection">
          <ConnectionControls />
        </Card>
      </div>
    </PageGrid>
  );
}
