// What the toolbar and the keys do through the backend.

import { backend } from "../backend";
import { captureView3D } from "../panels/capture";
import { useApp } from "../state/store";

/** How long a toast stays unless it says otherwise (ms). */
export const TOAST_MS = 5000;
/** How long the toast for a snapshot with nothing to capture stays (ms), as the viewer's. */
const NOTHING_TO_CAPTURE_MS = 6000;

/** Pauses when running, resumes when paused (as the latest snapshot tells). */
export function togglePause() {
  const paused = useApp.getState().snapshot?.paused ?? false;
  backend()
    .invoke("pause", { on: !paused })
    .catch((err: unknown) => useApp.getState().pushToast(String(err), "bad", TOAST_MS));
}

/**
 * Saves the picture of the 3D view (else of the first canvas, while the 3D view is closed) as
 * a PNG. The app reports the outcome in the footer, saved or not; only a window with no
 * picture to capture is reported here, as the app never hears of it.
 */
export async function saveSnapshot() {
  const base64 =
    (await captureView3D()) ?? document.querySelector("canvas")?.toDataURL("image/png") ?? null;
  if (base64 === null) {
    useApp
      .getState()
      .pushToast("could not save the snapshot: nothing to capture", "warn", NOTHING_TO_CAPTURE_MS);
    return;
  }
  await backend()
    .invoke("save_snapshot_png", { base64 })
    .catch(() => {});
}
