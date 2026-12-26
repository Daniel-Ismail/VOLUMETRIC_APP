// What every window of the app starts: the theme, the snapshot polling, the app's facts and
// settings, and the settings and toast events.

import { useEffect, useLayoutEffect } from "react";
import { backend } from "../backend";
import type { AppInfo, Settings as SettingsRecord, ToastEvent } from "../backend/types";
import { followTheme } from "../lib/theme";
import { followAppliedRange } from "../state/appliedRange";
import { startPolling, useApp } from "../state/store";
import { ERROR_MS, STORE_FAILED, TOAST_MS } from "./actions";

/** How often the app's facts (the size of the data folder) are read again (ms). */
const INFO_MS = 60_000;

/** Starts it all while the window is mounted, and stops it when the window goes. */
export function useAppStart(): void {
  useLayoutEffect(() => followTheme(), []);

  useEffect(() => {
    const b = backend();
    const app = useApp.getState();
    let live = true;
    const unlisten = [
      b.listen("settings-changed", (record) => app.setSettings(record as SettingsRecord)),
      b.listen("toast", (payload) => {
        const t = payload as ToastEvent;
        app.pushToast(t.text, t.tone, t.ms > 0 ? t.ms : TOAST_MS);
      }),
    ];
    async function readInfo(): Promise<AppInfo | null> {
      try {
        const info = await b.invoke<AppInfo>("app_info");
        if (!live) return null;
        useApp.setState({ appInfo: info });
        return info;
      } catch {
        return null;
      }
    }
    void readInfo().then((info) => {
      if (info && !info.store_ok) app.pushToast(STORE_FAILED, "bad", ERROR_MS);
    });
    const infoTimer = setInterval(() => void readInfo(), INFO_MS);
    b.invoke<SettingsRecord>("settings_get")
      .then((record) => live && app.setSettings(record))
      .catch(() => {});
    const stopRange = followAppliedRange();
    const stop = startPolling(b);
    return () => {
      live = false;
      clearInterval(infoTimer);
      stop();
      stopRange();
      for (const off of unlisten) off();
    };
  }, []);
}
