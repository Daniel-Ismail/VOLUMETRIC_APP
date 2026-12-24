// The window's own title bar: brand and site, the link, Export, mode, run and warnings pills, the clock,
// the theme button and the window buttons. Inside the app the bar drags the window; in a browser the buttons do nothing.

import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Download, Minus, Moon, Pause, Play, Square, Sun, X } from "lucide-react";
import { Button } from "../components/Button";
import { Pill } from "../components/Pill";
import { usePending } from "../lib/usePending";
import { sendSettings } from "../panels/sendSettings";
import { useApp } from "../state/store";
import { togglePause } from "./actions";

const inApp = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function windowAction(act: "minimize" | "toggleMaximize" | "close") {
  if (!inApp) return;
  void getCurrentWindow()[act]().catch(() => {});
}

const two = (n: number) => String(n).padStart(2, "0");

/** "HH:MM:SS" in local time. */
function clockText(d: Date): string {
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span data-tauri-drag-region className="num shrink-0 px-2 text-xs text-muted">
      {clockText(now)}
    </span>
  );
}

/** The product mark: a yellow tile with a heap on a belt. */
function BrandMark() {
  return (
    <svg data-tauri-drag-region className="shrink-0" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="1" y="1" width="22" height="22" rx="4" fill="#ffcd11" stroke="#1A1A1A" strokeWidth="1.5" />
      <path d="M4 17 L9 9 L12 13 L15 8 L20 17 Z" fill="#1A1A1A" />
      <rect x="4" y="18.5" width="16" height="1.5" rx="0.75" fill="#1A1A1A" />
    </svg>
  );
}

const WINDOW_BUTTON =
  "flex h-10 w-12 items-center justify-center text-muted transition-colors duration-150 hover:bg-line-soft hover:text-ink focus-visible:-outline-offset-2";

/** Goes to the other of the two themes; following Windows is chosen in Settings. */
function ThemeButton() {
  const other = useApp((s) => (s.resolvedTheme === "dark" ? "light" : "dark"));
  const Icon = other === "light" ? Sun : Moon;
  return (
    <button
      type="button"
      aria-label={`Switch to ${other} theme`}
      title={`Switch to ${other} theme`}
      className={WINDOW_BUTTON}
      onClick={() => void sendSettings({ theme: other })}
    >
      <Icon size={16} strokeWidth={1.7} />
    </button>
  );
}

export function TitleBar() {
  const head = useApp((s) => s.snapshot);
  // The run pill takes no second click until the app has answered.
  const [pending, run] = usePending<"pause">();
  const warnings = head?.warnings.active.length ?? 0;
  return (
    <header
      data-tauri-drag-region
      className="flex h-10 shrink-0 items-center gap-2 border-b border-line bg-chrome pl-3"
    >
      <BrandMark />
      <span data-tauri-drag-region className="shrink-0 text-md font-bold tracking-wider text-ink">
        MINING SENTRY
      </span>
      {head?.site_name && (
        <span data-tauri-drag-region title={head.site_name} className="max-w-64 truncate text-sm text-muted">
          {head.site_name}
        </span>
      )}
      <div data-tauri-drag-region className="flex min-w-0 flex-1 items-center justify-end gap-2">
        {head && (
          <Pill
            text={head.link_pill[0]}
            tone={head.link_pill[1]}
            title="Connection"
            onClick={() => useApp.getState().openSheet("connection")}
          />
        )}
        <Button className="shrink-0 px-2!" onClick={() => useApp.getState().openSheet("export")}>
          <Download size={16} strokeWidth={1.7} aria-hidden="true" />
          Export
        </Button>
        {head && (
          <>
            <Pill text={head.mode_pill[0]} tone={head.mode_pill[1]} />
            <Pill
              text={head.paused ? "PAUSED" : "RUNNING"}
              tone={head.paused ? "warn" : "accent"}
              icon={head.paused ? <Play size={12} aria-hidden="true" /> : <Pause size={12} aria-hidden="true" />}
              label={head.paused ? "Resume" : "Pause"}
              title={head.paused ? "Resume" : "Pause"}
              disabled={pending.has("pause")}
              onClick={() => void run("pause", togglePause)}
            />
            {warnings > 0 && (
              <Pill
                text={`${warnings} ${warnings === 1 ? "warning" : "warnings"}`}
                tone="warn"
                title="Alerts"
                onClick={() => useApp.getState().setPage("alerts")}
              />
            )}
          </>
        )}
      </div>
      <Clock />
      <div className="flex shrink-0 items-center">
        <ThemeButton />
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
