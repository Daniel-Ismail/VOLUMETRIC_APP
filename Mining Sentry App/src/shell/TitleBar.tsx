// The window's own title bar: brand, the run, mode and link pills, the clock and the
// window buttons. Inside the app the bar drags the window; in a browser the buttons do nothing.

import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, X } from "lucide-react";
import { Pill } from "../components/Pill";
import { useApp } from "../state/store";
import { openPanel } from "./panels";

const inApp = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function windowAction(act: "minimize" | "toggleMaximize" | "close") {
  if (!inApp) return;
  void getCurrentWindow()[act]().catch(() => {});
}

const two = (n: number) => String(n).padStart(2, "0");

/** "YYYY-MM-DD  HH:MM:SS" in local time, two spaces between date and time as in the viewer. */
export function clockText(d: Date): string {
  const date = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  return `${date}  ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span data-tauri-drag-region className="num whitespace-pre text-xs text-muted">
      {clockText(now)}
    </span>
  );
}

/** The product mark: a yellow tile with a heap on a belt. */
function BrandMark() {
  return (
    <svg data-tauri-drag-region width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="1" y="1" width="22" height="22" rx="4" fill="#ffcd11" stroke="#1A1A1A" strokeWidth="1.5" />
      <path d="M4 17 L9 9 L12 13 L15 8 L20 17 Z" fill="#1A1A1A" />
      <rect x="4" y="18.5" width="16" height="1.5" rx="0.75" fill="#1A1A1A" />
    </svg>
  );
}

const WINDOW_BUTTON =
  "flex h-10 w-12 items-center justify-center text-muted transition-colors duration-150 hover:bg-hover hover:text-ink";

export function TitleBar() {
  const head = useApp((s) => s.snapshot);
  return (
    <header
      data-tauri-drag-region
      className="flex h-10 shrink-0 items-center gap-2 border-b border-line bg-bg pl-2"
    >
      <BrandMark />
      <span data-tauri-drag-region className="text-md font-bold tracking-wider text-ink">
        MINING SENTRY
      </span>
      <div data-tauri-drag-region className="flex flex-1 items-center justify-end gap-2">
        {head && (
          <>
            <Pill text={head.run_pill[0]} tone={head.run_pill[1]} />
            <Pill text={head.mode_pill[0]} tone={head.mode_pill[1]} />
            <Pill
              text={head.link_pill[0]}
              tone={head.link_pill[1]}
              title="Connection"
              onClick={() => openPanel("connection")}
            />
          </>
        )}
      </div>
      <Clock />
      <div className="flex items-center">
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
      </div>
    </header>
  );
}
