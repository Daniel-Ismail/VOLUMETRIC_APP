// Minimise, maximise and close, at the right end of a window's own bar. In a browser they do nothing.

import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, X } from "lucide-react";

const inApp = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function windowAction(act: "minimize" | "toggleMaximize" | "close") {
  if (!inApp) return;
  void getCurrentWindow()[act]().catch(() => {});
}

/** The look of a button that is as tall as the bar. */
export const WINDOW_BUTTON =
  "flex h-10 w-12 items-center justify-center text-muted transition-colors duration-150 hover:bg-line-soft hover:text-ink focus-visible:-outline-offset-2";

export function WindowButtons() {
  return (
    <>
      <button type="button" aria-label="Minimise" className={WINDOW_BUTTON} onClick={() => windowAction("minimize")}>
        <Minus size={16} />
      </button>
      <button type="button" aria-label="Maximise" className={WINDOW_BUTTON} onClick={() => windowAction("toggleMaximize")}>
        <Square size={14} />
      </button>
      <button
        type="button"
        aria-label="Close"
        className={`${WINDOW_BUTTON} hover:bg-bad-face hover:text-bad`}
        onClick={() => windowAction("close")}
      >
        <X size={16} />
      </button>
    </>
  );
}
