// The Live page: the belt in 3D, from above and in profile, the key figures and the belt's
// controls. The 3D scene is loaded on its own, so three.js sits in a chunk of its own.

import { lazy, Suspense } from "react";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { Toggle } from "../components/Toggle";
import { usePending } from "../lib/usePending";
import { Belt } from "../panels/Belt";
import { KeyFigures } from "../panels/KeyFigures";
import { Profile } from "../panels/Profile";
import { TopView } from "../panels/TopView";
import { saveSnapshot } from "../shell/actions";
import { useApp } from "../state/store";
import { PageGrid, PANEL_BODY } from "./PageGrid";

const View3D = lazy(() => import("../panels/View3D"));

/** The 3D view's switches, the way back to its first view, and its picture. */
function View3DActions() {
  const coverage = useApp((s) => s.coverage);
  const mesh = useApp((s) => s.mesh);
  // Snapshot takes no second click until the app has answered.
  const [pending, run] = usePending<"snapshot">();
  return (
    <>
      <Toggle label="Coverage" on={coverage} onChange={(on) => useApp.setState({ coverage: on })} />
      <Toggle label="Mesh" on={mesh} onChange={(on) => useApp.setState({ mesh: on })} />
      <Button onClick={() => useApp.getState().requestResetView()}>Reset view</Button>
      <Button variant="primary" disabled={pending.has("snapshot")} onClick={() => void run("snapshot", saveSnapshot)}>
        Snapshot
      </Button>
    </>
  );
}

export function LivePage() {
  return (
    <PageGrid className="grid-cols-3 grid-rows-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <Card id="view3d" page="live" title="3D view" className="col-span-2" actions={<View3DActions />}>
        <Suspense
          fallback={
            <div className="flex h-full items-center justify-center text-xs font-semibold tracking-wide text-muted">
              LOADING 3D VIEW
            </div>
          }
        >
          <View3D />
        </Suspense>
      </Card>
      <Card id="topview" page="live" title="Top view" bodyClassName={PANEL_BODY}>
        <TopView />
      </Card>
      <Card id="kpis" page="live" title="Key figures" bodyClassName={PANEL_BODY}>
        <KeyFigures />
      </Card>
      <Card id="belt" page="live" title="Belt" bodyClassName={PANEL_BODY}>
        <Belt />
      </Card>
      <Card id="profile" page="live" title="Cross-belt profile" bodyClassName={PANEL_BODY}>
        <Profile />
      </Card>
    </PageGrid>
  );
}
