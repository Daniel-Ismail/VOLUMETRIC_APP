// The window's own title bar: brand and site, the link, Export, mode, run, recording and warnings
// pills, the date and time, the theme button and the window buttons. Inside the app the bar drags
// the window; in a browser the buttons do nothing.

import { useEffect, useState } from "react";
import { Download, Moon, Pause, Play, Sun } from "lucide-react";
import { Button } from "../components/Button";
import { Pill } from "../components/Pill";
import { clockDateText, withSeparators } from "../lib/format";
import { usePending } from "../lib/usePending";
import { sendSettings } from "../panels/sendSettings";
import { useApp } from "../state/store";
import { togglePause } from "./actions";
import { WINDOW_BUTTON, WindowButtons } from "./WindowButtons";

function Clock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span data-tauri-drag-region className="num shrink-0 px-2 text-xs text-muted">
      {clockDateText(now)}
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
      {/* The site takes what the pills leave: its name is cut before any of theirs. */}
      <div data-tauri-drag-region className="min-w-0 flex-1">
        {head?.site_name && (
          <span data-tauri-drag-region title={head.site_name} className="block max-w-64 truncate text-sm text-muted">
            {head.site_name}
          </span>
        )}
      </div>
      {/* Of the pills only the link's, which may name a file, is cut where the bar is too narrow. */}
      <div data-tauri-drag-region className="flex min-w-0 items-center justify-end gap-2">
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
            <Pill fixed text={head.mode_pill[0]} tone={head.mode_pill[1]} />
            <Pill
              fixed
              text={head.paused ? "PAUSED" : "RUNNING"}
              tone={head.paused ? "warn" : "accent"}
              icon={head.paused ? <Play size={12} aria-hidden="true" /> : <Pause size={12} aria-hidden="true" />}
              label={head.paused ? "Resume" : "Pause"}
              title={head.paused ? "Resume" : "Pause"}
              disabled={pending.has("pause")}
              onClick={() => void run("pause", togglePause)}
            />
            {head.recording && (
              <Pill fixed text={`REC · ${withSeparators(String(head.recording_frames))} frames`} tone="bad" />
            )}
            {warnings > 0 && (
              <Pill
                fixed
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
        <WindowButtons />
      </div>
    </header>
  );
}
