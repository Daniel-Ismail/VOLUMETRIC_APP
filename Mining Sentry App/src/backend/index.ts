// The backend for this window: the app's when it runs inside Tauri, else the mock.

import { mockBackend } from "./mock";
import { tauriBackend } from "./tauri";
import type { Backend } from "./types";

let current: Backend | null = null;

/** The one backend of this window. */
export function backend(): Backend {
  current ??=
    typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
      ? tauriBackend()
      : mockBackend();
  return current;
}
