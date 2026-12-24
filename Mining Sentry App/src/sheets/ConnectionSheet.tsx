// The connection, over any page.

import { Sheet } from "../shell/Sheet";
import { ConnectionControls } from "./ConnectionControls";

export function ConnectionSheet() {
  return (
    <Sheet id="connection" title="Connection">
      <div className="p-2">
        <ConnectionControls />
      </div>
    </Sheet>
  );
}
