// The backend inside the app window: the Tauri commands and events.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import type { Backend } from "./types";

/** The raw reply of the `snapshot` command as bytes. */
function asBytes(reply: unknown): Uint8Array | null {
  if (reply instanceof Uint8Array) return reply;
  if (reply instanceof ArrayBuffer) return new Uint8Array(reply);
  if (Array.isArray(reply)) return Uint8Array.from(reply as number[]);
  return null;
}

export function tauriBackend(): Backend {
  return {
    async snapshot(since) {
      return asBytes(await invoke<unknown>("snapshot", { since: Number(since) }));
    },
    invoke<T>(cmd: string, args?: Record<string, unknown>) {
      return invoke<T>(cmd, args);
    },
    listen(event, cb) {
      let stopped = false;
      let unlisten: (() => void) | null = null;
      listen<unknown>(event, (e) => cb(e.payload)).then(
        (fn) => {
          if (stopped) fn();
          else unlisten = fn;
        },
        (err: unknown) => {
          const text = `could not listen to '${event}': ${String(err)}`;
          invoke("log_line", { level: "warn", text }).catch(() => {});
        },
      );
      return () => {
        stopped = true;
        unlisten?.();
        unlisten = null;
      };
    },
    pickFile({ title, extensions }) {
      // Dialog filters go by extension only; the name tells which files are meant.
      return open({
        title,
        multiple: false,
        directory: false,
        filters: [{ name: "Frame recordings (*_frames.csv)", extensions }],
      });
    },
  };
}
