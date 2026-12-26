// A page in a window of its own: a bar with its title and the window buttons, the page below it,
// and what opens over it. The keys of the main window are not bound here; only Escape closes a
// question, as it does there.

import { useEffect, useLayoutEffect, type ComponentType } from "react";
import { AlertsPage } from "../pages/alerts/AlertsPage";
import { HistoryPage } from "../pages/history/HistoryPage";
import { useApp } from "../state/store";
import { Dialog } from "./Dialog";
import { Toasts } from "./Toasts";
import { useAppStart } from "./useAppStart";
import { WindowButtons } from "./WindowButtons";
import type { WindowPage } from "./windowParam";

const VIEWS: Record<WindowPage, readonly [title: string, view: ComponentType]> = {
  history: ["Mining Sentry · History", HistoryPage],
  alerts: ["Mining Sentry · Alerts", AlertsPage],
};

export function PageWindow({ page }: { page: WindowPage }) {
  const [title, Page] = VIEWS[page];

  // The store starts so in this window; the card maximised in the main window is that window's own.
  useLayoutEffect(() => {
    useApp.setState({ windowPage: page, maximised: {} });
    return () => useApp.setState({ windowPage: null });
  }, [page]);

  useAppStart();

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const { dialog, closeDialog } = useApp.getState();
      if (e.key !== "Escape" || e.repeat || dialog === null) return;
      e.preventDefault();
      closeDialog();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex h-full min-h-[600px] min-w-[960px] flex-col bg-bg text-ink">
      <header
        data-tauri-drag-region
        className="flex h-10 shrink-0 items-center justify-between border-b border-line bg-chrome pl-4"
      >
        <h1 data-tauri-drag-region className="text-sm font-semibold text-ink">{title}</h1>
        <div className="flex shrink-0 items-center">
          <WindowButtons />
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-auto p-4">
        <Page />
      </main>
      <Dialog />
      <Toasts />
    </div>
  );
}
