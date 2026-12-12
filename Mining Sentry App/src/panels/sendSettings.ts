// Settings changes from the panels: the engine's record comes back and becomes the store's.

import { backend } from "../backend";
import type { Settings, SettingsReply } from "../backend/types";
import { useApp } from "../state/store";

/** How long the message of a failed change stays (ms). */
const ERROR_MS = 6000;

/**
 * Sends a settings change; the engine's record comes back and becomes the store's. A failure
 * is toasted. Settles when the record is in (or the failure shown).
 */
export function sendSettings(patch: Partial<Settings>): Promise<void> {
  return backend()
    .invoke<SettingsReply>("settings_set", { patch })
    .then((reply) => useApp.getState().setSettings(reply.settings))
    .catch((err: unknown) => {
      useApp.getState().pushToast(String(err), "bad", ERROR_MS);
    });
}
