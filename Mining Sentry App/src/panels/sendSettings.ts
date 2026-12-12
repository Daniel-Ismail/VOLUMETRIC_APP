// Settings changes from the panels: the engine's record comes back and becomes the store's.

import { backend } from "../backend";
import type { Settings, SettingsReply } from "../backend/types";
import { useApp } from "../state/store";

/** How long the message of a failed change stays (ms). */
const ERROR_MS = 6000;

/**
 * Sends a settings change; the engine's record comes back and becomes the store's, and the
 * keys it did not take go to `onRejected` when there are any. A failure is toasted. Settles
 * when the record is in (or the failure shown).
 */
export function sendSettings(
  patch: Partial<Settings>,
  onRejected?: (keys: string[]) => void,
): Promise<void> {
  return backend()
    .invoke<SettingsReply>("settings_set", { patch })
    .then((reply) => {
      useApp.getState().setSettings(reply.settings);
      if (reply.rejected.length > 0) onRejected?.(reply.rejected);
    })
    .catch((err: unknown) => {
      useApp.getState().pushToast(String(err), "bad", ERROR_MS);
    });
}
