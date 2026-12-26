// What the title bar, the pages and the keys do through the backend.

import { backend } from "../backend";
import type { Backend, Tone } from "../backend/types";
import { captureView3D } from "../panels/capture";
import { useApp } from "../state/store";

/** How long a toast stays unless it says otherwise (ms). */
export const TOAST_MS = 5000;
/** How long a toast about an error stays (ms). */
export const ERROR_MS = 6000;
/** Told at start, and in Settings, when the database could not be opened. */
export const STORE_FAILED = "database could not be opened · nothing is stored";
/** How long the toast for a snapshot with nothing to capture stays (ms), as the viewer's. */
const NOTHING_TO_CAPTURE_MS = 6000;

/**
 * Pauses when running, resumes when paused (as the latest snapshot tells); settles when the
 * app has answered.
 */
export function togglePause(): Promise<void> {
  const paused = useApp.getState().snapshot?.paused ?? false;
  return backend()
    .invoke("pause", { on: !paused })
    .then(() => {})
    .catch((err: unknown) => {
      useApp.getState().pushToast(String(err), "bad", TOAST_MS);
    });
}

/**
 * Saves the picture of the 3D view as a PNG. The app reports the outcome in the footer, saved
 * or not; only a window with no 3D view to capture is reported here, as the app never hears
 * of it.
 */
export async function saveSnapshot() {
  const base64 = await captureView3D();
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

/** What `open_folder` opens. */
export type Folder = "data" | "exports" | "recordings" | "log";

/** Opens a folder (or the log). Its window is the answer: only a failure is toasted. */
export async function openFolder(kind: Folder): Promise<void> {
  try {
    await backend().invoke("open_folder", { kind });
  } catch (err) {
    useApp.getState().pushToast(String(err), "bad", ERROR_MS);
  }
}

/** Asks for a file and hands its path to `cmd`, whose reply is toasted; nothing when the dialog is cancelled. */
export async function importFile(cmd: string, file: Parameters<Backend["pickFile"]>[0]): Promise<void> {
  const { pushToast } = useApp.getState();
  try {
    const path = await backend().pickFile(file);
    if (path === null) return;
    pushToast(await backend().invoke<string>(cmd, { path }), "ok", TOAST_MS);
  } catch (err) {
    pushToast(String(err), "bad", ERROR_MS);
  }
}

/** Runs `cmd` and toasts its reply, or `text` when given, in `tone`; a failure is toasted as an error. */
export async function runAndTell(cmd: string, tone: Tone, text?: string): Promise<void> {
  const { pushToast } = useApp.getState();
  try {
    const reply = await backend().invoke<unknown>(cmd);
    pushToast(text ?? String(reply), tone, TOAST_MS);
  } catch (err) {
    pushToast(String(err), "bad", ERROR_MS);
  }
}

/** Sets the counters of the outlier filter back to zero and says so, as the viewer's note. */
export function resetSpikeCounters(): Promise<void> {
  return runAndTell("spike_reset", "ok", "counters reset");
}
