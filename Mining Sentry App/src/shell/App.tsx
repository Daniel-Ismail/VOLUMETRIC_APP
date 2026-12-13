// The window: title bar, toolbar, the dock of panels, the status line, toasts and the
// shortcuts sheet. It starts the snapshot polling, reads the app's facts and settings,
// follows the settings and toast events, binds the keys and applies the theme.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { backend } from "../backend";
import type { AppInfo, Settings, ToastEvent } from "../backend/types";
import { bindKeys } from "../lib/keys";
import { followTheme } from "../lib/theme";
import { followAppliedRange } from "../state/appliedRange";
import { startPolling, useApp } from "../state/store";
import { ERROR_MS, STORE_FAILED, TOAST_MS, togglePause } from "./actions";
import { Footer } from "./Footer";
import { Layout } from "./Layout";
import { togglePanel } from "./panels";
import { Shortcuts } from "./Shortcuts";
import { TitleBar } from "./TitleBar";
import { Toasts } from "./Toasts";
import { Toolbar } from "./Toolbar";

export default function App() {
  const dark = useApp((s) => s.resolvedTheme === "dark");
  const [sheet, setSheet] = useState(false);
  const sheetOpen = useRef(false);
  sheetOpen.current = sheet;

  useLayoutEffect(() => followTheme(), []);

  useEffect(() => {
    const b = backend();
    const app = useApp.getState();
    let live = true;
    const unlisten = [
      b.listen("settings-changed", (record) => app.setSettings(record as Settings)),
      b.listen("toast", (payload) => {
        const t = payload as ToastEvent;
        app.pushToast(t.text, t.tone, t.ms > 0 ? t.ms : TOAST_MS);
      }),
    ];
    b.invoke<AppInfo>("app_info")
      .then((info) => {
        if (!live) return;
        useApp.setState({ appInfo: info });
        if (!info.store_ok) app.pushToast(STORE_FAILED, "bad", ERROR_MS);
      })
      .catch(() => {});
    b.invoke<Settings>("settings_get")
      .then((record) => live && app.setSettings(record))
      .catch(() => {});
    const stopRange = followAppliedRange();
    const stop = startPolling(b);
    return () => {
      live = false;
      stop();
      stopRange();
      for (const off of unlisten) off();
    };
  }, []);

  useEffect(
    () =>
      bindKeys({
        pause: togglePause,
        resetView: () => useApp.getState().requestResetView(),
        spikeMonitor: () => togglePanel("spike"),
        dashboard: () => togglePanel("dashboard"),
        exportPanel: () => togglePanel("export"),
        shortcuts: () => setSheet(true),
        close: () => {
          if (!sheetOpen.current) return false;
          setSheet(false);
          return true;
        },
      }),
    [],
  );

  return (
    <div className="flex h-full min-h-[720px] min-w-[1280px] flex-col bg-bg text-ink">
      <TitleBar />
      <Toolbar onShortcuts={() => setSheet(true)} />
      <main className="min-h-0 flex-1">
        <Layout dark={dark} />
      </main>
      <Footer />
      <Toasts />
      <Shortcuts open={sheet} onClose={() => setSheet(false)} />
    </div>
  );
}
