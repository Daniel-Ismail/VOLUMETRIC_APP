// The 3D VIEW panel: the scene is loaded on its own, so three.js sits in a chunk of its own.

import { lazy, Suspense } from "react";

const View3D = lazy(() => import("./View3D"));

export function View3DPanel() {
  return (
    <Suspense
      fallback={
        <div className="flex h-full items-center justify-center text-xs font-semibold tracking-wide text-muted">
          LOADING 3D VIEW
        </div>
      }
    >
      <View3D />
    </Suspense>
  );
}
