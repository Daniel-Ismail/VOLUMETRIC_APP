// The belt in 3D with its switches. The scene is loaded on its own, so three.js sits in a
// chunk of its own.

import { lazy, Suspense } from "react";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { Toggle } from "../../components/Toggle";
import { usePending } from "../../lib/usePending";
import { saveSnapshot } from "../../shell/actions";
import { useApp } from "../../state/store";

const View3D = lazy(() => import("../../panels/View3D"));

/** The 3D view's switches, the sheet of its controls, the way back to its first view, and its picture. */
function View3DActions() {
  const coverage = useApp((s) => s.coverage);
  const mesh = useApp((s) => s.mesh);
  // Snapshot takes no second click until the app has answered.
  const [pending, run] = usePending<"snapshot">();
  return (
    <>
      <Toggle label="Coverage" on={coverage} onChange={(on) => useApp.getState().setCoverage(on)} />
      <Toggle label="Mesh" on={mesh} onChange={(on) => useApp.getState().setMesh(on)} />
      <Button onClick={() => useApp.getState().openSheet("adjust")}>Adjust</Button>
      <Button onClick={() => useApp.getState().requestResetView()}>Reset view</Button>
      {/* It is off while its own picture is taken; by the mark the picture shows it as it was. */}
      <Button
        variant="primary"
        data-snapshot-button
        disabled={pending.has("snapshot")}
        onClick={() => void run("snapshot", saveSnapshot)}
      >
        Snapshot
      </Button>
    </>
  );
}

export function View3DCard({ className = "" }: { className?: string }) {
  const subtitle = useApp((s) => s.snapshot?.subtitle_3d);
  const overlay = useApp((s) => s.snapshot?.overlay);
  return (
    <Card
      id="view3d"
      page="live"
      title="Belt in 3D"
      subtitle={subtitle && <span title={subtitle}>{subtitle}</span>}
      className={`py-1.5! short:gap-1 ${className}`}
      actions={<View3DActions />}
    >
      <div className="relative min-h-0 flex-1">
        <Suspense
          fallback={
            <div className="flex h-full items-center justify-center text-xs font-semibold tracking-wide text-muted">
              LOADING 3D VIEW
            </div>
          }
        >
          <View3D />
        </Suspense>
        {overlay && (
          <p
            role="status"
            className="pointer-events-none absolute top-1/2 left-1/2 z-10 w-max max-w-full -translate-1/2 whitespace-pre-line rounded-lg border border-warn/60 bg-chrome/90 px-4 py-2 text-center text-sm text-ink"
          >
            {overlay}
          </p>
        )}
      </div>
    </Card>
  );
}
