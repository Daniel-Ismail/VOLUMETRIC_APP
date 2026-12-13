// The control bar: pause, the 3D view's switches, the snapshot, and the panels' buttons.

import { Button } from "../components/Button";
import { Toggle } from "../components/Toggle";
import { usePending } from "../lib/usePending";
import type { PanelId } from "../panels/ids";
import { useApp } from "../state/store";
import { saveSnapshot, togglePause } from "./actions";
import { openPanel } from "./panels";

const PANEL_BUTTONS: [PanelId, string][] = [
  ["dashboard", "DASHBOARD"],
  ["filter", "OUTLIER FILTER"],
  ["spike", "SPIKE MONITOR"],
  ["export", "EXPORT"],
  ["settings", "SETTINGS"],
  ["connection", "CONNECTION"],
];

export function Toolbar({ onShortcuts }: { onShortcuts(): void }) {
  const paused = useApp((s) => s.snapshot?.paused ?? false);
  const coverage = useApp((s) => s.coverage);
  const mesh = useApp((s) => s.mesh);
  // PAUSE and SNAPSHOT take no second click until the app has answered.
  const [pending, run] = usePending<"pause" | "snapshot">();
  return (
    <nav className="flex shrink-0 items-center gap-2 border-b border-line bg-bg px-2 py-2">
      <Button
        variant={paused ? "warn" : "primary"}
        className="w-28"
        disabled={pending.has("pause")}
        onClick={() => void run("pause", togglePause)}
      >
        {paused ? "▶  RESUME" : "❚❚  PAUSE"}
      </Button>
      <Toggle label="COVERAGE" on={coverage} onChange={(on) => useApp.setState({ coverage: on })} />
      <Toggle label="MESH" on={mesh} onChange={(on) => useApp.setState({ mesh: on })} />
      <Button onClick={() => useApp.getState().requestResetView()}>RESET VIEW</Button>
      <Button disabled={pending.has("snapshot")} onClick={() => void run("snapshot", saveSnapshot)}>
        SNAPSHOT
      </Button>
      <div className="flex-1" />
      {PANEL_BUTTONS.map(([id, label]) => (
        <Button key={id} onClick={() => openPanel(id)}>
          {label}
        </Button>
      ))}
      <Button aria-label="Keyboard shortcuts" className="w-8 px-0" onClick={onShortcuts}>
        ?
      </Button>
    </nav>
  );
}
