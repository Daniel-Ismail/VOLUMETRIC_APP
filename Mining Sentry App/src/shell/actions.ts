// What the toolbar and the keys do through the backend.

import { backend } from "../backend";
import { useApp } from "../state/store";

/** How long a toast stays unless it says otherwise (ms). */
export const TOAST_MS = 5000;
/** The viewer's times for the snapshot messages (ms). */
const SAVED_MS = 5000;
const FAILED_MS = 6000;

/** Pauses when running, resumes when paused (as the latest snapshot tells). */
export function togglePause() {
  const paused = useApp.getState().snapshot?.paused ?? false;
  backend()
    .invoke("pause", { on: !paused })
    .catch((err: unknown) => useApp.getState().pushToast(String(err), "bad", TOAST_MS));
}

/** "<folder><sep><file>" of a saved file's path, as the viewer reports it. */
export function shortPath(path: string): string {
  const sep = path.includes("\\") ? "\\" : "/";
  return path.split(/[\\/]/).filter(Boolean).splice(-2).join(sep);
}

/** Saves the picture of the 3D view (the marked canvas, else the first one) as a PNG. */
export async function saveSnapshot() {
  const { pushToast } = useApp.getState();
  try {
    const canvas =
      document.querySelector<HTMLCanvasElement>("canvas[data-snapshot]") ??
      document.querySelector<HTMLCanvasElement>("canvas");
    if (!canvas) throw "nothing to capture";
    const path = await backend().invoke<string>("save_snapshot_png", {
      base64: canvas.toDataURL("image/png"),
    });
    pushToast(`saved ${shortPath(path)}`, "muted", SAVED_MS);
  } catch (err) {
    pushToast(`could not save the snapshot: ${String(err)}`.substring(0, 80), "warn", FAILED_MS);
  }
}
