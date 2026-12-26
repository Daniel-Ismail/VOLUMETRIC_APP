// The pages, with the count of warnings in force on Alerts, and what is said under them: the
// recording, the data folder and the sensors. Below 1360 px of window width only the icons stay.

import type { ReactNode } from "react";
import { Circle, Cpu, HardDrive } from "lucide-react";
import { fmtBytes, withSeparators } from "../lib/format";
import { useApp } from "../state/store";
import { PAGES, type PageEntry } from "./pages";

function PageButton({ page, badge }: { page: PageEntry; badge: number }) {
  const current = useApp((s) => s.page === page.id);
  const Icon = page.icon;
  return (
    <button
      type="button"
      title={page.title}
      aria-current={current ? "page" : undefined}
      onClick={() => useApp.getState().setPage(page.id)}
      className={`relative flex h-10 shrink-0 items-center gap-3 rounded-md px-3 text-base transition-colors duration-150 rail:justify-center rail:px-0 ${
        current ? "bg-accent-soft font-semibold text-accent" : "font-medium text-ink-2 hover:bg-line-soft hover:text-ink"
      } ${page.id === "settings" ? "mt-auto" : ""}`}
    >
      <Icon size={18} strokeWidth={1.7} aria-hidden="true" />
      <span className="rail:sr-only">{page.title}</span>
      {badge > 0 && (
        <span className="num ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-badge px-1 text-xs font-bold text-badge-ink rail:absolute rail:top-0 rail:right-0">
          {badge}
        </span>
      )}
    </button>
  );
}

/** A muted line under the pages: its icon stays, with the text as its title, where there is no room. */
function Note({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <p title={text} className="flex min-h-5 items-center gap-2 px-3 text-xs text-muted rail:justify-center rail:px-0">
      {icon}
      <span className="num truncate rail:sr-only">{text}</span>
    </p>
  );
}

export function Sidebar() {
  const warnings = useApp((s) => s.snapshot?.warnings.active.length ?? 0);
  const recording = useApp((s) => s.snapshot?.recording ?? false);
  const frames = useApp((s) => s.snapshot?.recording_frames ?? 0);
  const bytes = useApp((s) => s.appInfo?.data_bytes);
  /** The first part of the line about the device: "3 × VL53L8CX 8×8". */
  const sensors = useApp((s) => s.snapshot?.header_subtitle.split("·")[0].trim());
  const days = useApp((s) => s.settings?.retention_days);
  return (
    <nav
      aria-label="Pages"
      className="flex w-56 shrink-0 flex-col gap-1 overflow-y-auto border-r border-line bg-chrome p-2 rail:w-16"
    >
      {PAGES.map((page) => (
        <PageButton key={page.id} page={page} badge={page.id === "alerts" ? warnings : 0} />
      ))}
      <div className="mt-2 flex shrink-0 flex-col border-t border-line pt-2">
        <Note
          icon={<Circle size={12} aria-hidden="true" className={`shrink-0 ${recording ? "fill-current text-bad" : ""}`} />}
          text={recording ? `Recording · ${withSeparators(String(frames))} frames` : "Recording off"}
        />
        {bytes !== undefined && days !== undefined && (
          <Note
            icon={<HardDrive size={12} aria-hidden="true" className="shrink-0" />}
            text={`Data ${fmtBytes(bytes)} · ${days} days`}
          />
        )}
        {sensors && <Note icon={<Cpu size={12} aria-hidden="true" className="shrink-0" />} text={sensors} />}
      </div>
    </nav>
  );
}
