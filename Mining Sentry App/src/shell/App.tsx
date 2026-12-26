// The window: title bar, sidebar, the page in view, the status line, and what opens over them.
// It starts the snapshot polling, reads the app's facts and settings, follows the settings and
// toast events, binds the keys and applies the theme.

import { useEffect, useLayoutEffect, useRef, type ComponentType } from "react";
import { backend } from "../backend";
import type { AppInfo, Settings as SettingsRecord, ToastEvent } from "../backend/types";
import { bindKeys, type KeyHandlers } from "../lib/keys";
import { followTheme } from "../lib/theme";
import { AlertsPage } from "../pages/alerts/AlertsPage";
import { DataPage } from "../pages/data/DataPage";
import { HistoryPage } from "../pages/history/HistoryPage";
import { LivePage } from "../pages/live/LivePage";
import { SensorsPage } from "../pages/sensors/SensorsPage";
import { TareLogSheet } from "../pages/sensors/TareSheet";
import { SettingsPage } from "../pages/settings/SettingsPage";
import { AdjustSheet } from "../sheets/AdjustSheet";
import { ConnectionSheet } from "../sheets/ConnectionSheet";
import { ExportSheet } from "../sheets/ExportSheet";
import { RawValuesSheet } from "../sheets/RawValuesSheet";
import { ShortcutsSheet } from "../sheets/ShortcutsSheet";
import { TareAllSheet } from "../sheets/TareAllSheet";
import { followAppliedRange } from "../state/appliedRange";
import { startPolling, useApp } from "../state/store";
import { ERROR_MS, STORE_FAILED, TOAST_MS, togglePause } from "./actions";
import { Dialog } from "./Dialog";
import type { PageId } from "./pages";
import { forgetOldLayout, loadPageState } from "./persist";
import { Sidebar } from "./Sidebar";
import { StatusBar } from "./StatusBar";
import { TitleBar } from "./TitleBar";
import { Toasts } from "./Toasts";

/** How often the app's facts (the size of the data folder) are read again (ms). */
const INFO_MS = 60_000;

const PAGE_VIEWS: Record<PageId, ComponentType> = {
  live: LivePage,
  sensors: SensorsPage,
  data: DataPage,
  history: HistoryPage,
  alerts: AlertsPage,
  settings: SettingsPage,
};

/** Escape: closes the dialog, which lies on top, else the sheet, else restores the page's maximised card. */
function escape(): boolean {
  const app = useApp.getState();
  if (app.dialog !== null) app.closeDialog();
  else if (app.sheet !== null) app.closeSheet();
  else if (app.maximised[app.page] !== undefined) app.setMaximised(app.page, null);
  else return false;
  return true;
}

/** The keys of the pages rest behind an open sheet: the page behind it would change unseen. */
function turnTo(page: PageId): void {
  const app = useApp.getState();
  if (app.sheet === null) app.setPage(page);
}

export default function App() {
  const page = useApp((s) => s.page);
  const maximised = useApp((s) => s.maximised[s.page]);
  const main = useRef<HTMLElement>(null);
  const Page = PAGE_VIEWS[page];

  useLayoutEffect(() => followTheme(), []);

  useLayoutEffect(() => {
    forgetOldLayout();
    useApp.setState(loadPageState());
  }, []);

  // A card kept as maximised that the page does not have would hide all the others.
  useLayoutEffect(() => {
    if (maximised !== undefined && !main.current?.querySelector("[data-maximised]")) {
      useApp.getState().setMaximised(page, null);
    }
  }, [page, maximised]);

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

  useEffect(() => {
    const app = useApp.getState();
    const handlers: KeyHandlers = {
      pause: togglePause,
      resetView: app.requestResetView,
      page: turnTo,
      alerts: () => turnTo("alerts"),
      history: () => turnTo("history"),
      exportSheet: () => app.openSheet("export"),
      adjust: () => app.openSheet("adjust"),
      shortcuts: () => app.openSheet("shortcuts"),
      escape,
    };
    // Behind an open dialog the keys rest, wherever the focus is.
    return bindKeys(handlers, () => useApp.getState().dialog !== null);
  }, []);

  return (
    <div className="flex h-full min-h-[720px] min-w-[1280px] flex-col bg-bg text-ink">
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main ref={main} className="min-h-0 min-w-0 flex-1 overflow-auto p-4 short:py-2">
          <Page />
        </main>
      </div>
      <StatusBar />
      <ConnectionSheet />
      <ExportSheet />
      <AdjustSheet />
      <ShortcutsSheet />
      <RawValuesSheet />
      <TareAllSheet />
      <TareLogSheet />
      <Dialog />
      <Toasts />
    </div>
  );
}
