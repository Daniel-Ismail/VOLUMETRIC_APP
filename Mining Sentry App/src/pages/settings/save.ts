// How the Settings page sends a change: a key the engine does not take is told.

import type { Settings } from "../../backend/types";
import { sendSettings } from "../../panels/sendSettings";
import { useApp } from "../../state/store";

/** How long a message about a setting stays (ms), as the viewer's footer. */
const FLASH_MS = 5000;

/** Says why a typed value was not taken. */
export function flash(text: string): void {
  useApp.getState().pushToast(text, "warn", FLASH_MS);
}

/** Sends `patch`; each key the engine did not take is said once, a failure is toasted. */
export function save(patch: Partial<Settings>): Promise<void> {
  return sendSettings(patch, (keys) => {
    for (const key of keys) flash(`${key}: value not accepted`);
  });
}
