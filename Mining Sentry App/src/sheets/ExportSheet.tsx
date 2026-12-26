// EXPORT: the figures of a period (since reset, the last hour, today, the last 24 hours or the
// whole volume log), its report, workbook and CSV files, the recording of the frames and the
// export folder. The label and the two figure lines come composed from the engine's `export_data`.

import { useState, type ReactNode } from "react";
import type { ExportData } from "../backend/types";
import { Button } from "../components/Button";
import { Section } from "../components/Section";
import { usePending } from "../lib/usePending";
import { usePolled } from "../lib/usePolled";
import { PERIODS } from "../panels/export/periods";
import { openFolder } from "../shell/actions";
import { Sheet } from "../shell/Sheet";
import { useApp } from "../state/store";
import { exportFiles, type ExportKind } from "./exportActions";
import { RecordButton } from "./RecordButton";

const EXPORTS: { kind: ExportKind; title: string }[] = [
  { kind: "report", title: "Report · PDF + PNG" },
  { kind: "workbook", title: "Workbook · XLSX" },
  { kind: "csv", title: "Export CSV" },
];
const CSV_HINT = "Export CSV writes Summary, Minutes, Hours, Days and Settings, each to a file of its own";

/** A caption with its value, as the viewer's info panel. */
function Fact({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-xs font-bold tracking-wide text-muted">{caption}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function ExportControls() {
  const period = useApp((s) => s.exportPeriod);
  const exportRunning = useApp((s) => s.exportRunning);
  const lastExport = useApp((s) => s.lastExport);
  const exportError = useApp((s) => s.exportError);
  /** Bumped after a recording command so the RECORDING line follows at once. */
  const [asked, setAsked] = useState(0);
  const data = usePolled<ExportData>("export_data", { period }, asked);
  const [pending, run] = usePending<"folder">();

  // The figures of an earlier period are not shown under the new one.
  const shown = data?.period === period ? data : null;

  return (
    <div className="flex flex-col gap-4 p-2">
      <Section title="Period">
        <div className="grid grid-cols-5 gap-2">
          {PERIODS.map(({ key, title, description }) => (
            <Button
              key={key}
              variant={key === period ? "primary" : "normal"}
              aria-pressed={key === period}
              aria-label={`${title} ${description}`}
              onClick={() => useApp.setState({ exportPeriod: key })}
              className="flex-col !gap-0 py-1"
            >
              <span>{title}</span>
              <span className="font-normal">{description}</span>
            </Button>
          ))}
        </div>
        <p data-testid="export-label" className="mt-1 whitespace-pre text-xs text-muted">
          {shown?.label ?? ""}
        </p>
        <p className="num overflow-hidden whitespace-pre text-sm font-bold text-ink">{shown?.line1 ?? ""}</p>
        <p className="num overflow-hidden whitespace-pre text-xs text-muted">{shown?.line2 ?? ""}</p>
      </Section>

      <Section title="Actions">
        <div className="flex flex-wrap items-center gap-2">
          {EXPORTS.map(({ kind, title }) => (
            <Button
              key={kind}
              variant={kind === "report" ? "primary" : "normal"}
              disabled={exportRunning}
              onClick={() => void exportFiles(kind, period)}
            >
              {title}
            </Button>
          ))}
          <RecordButton onAnswered={() => setAsked((n) => n + 1)} />
          <Button disabled={pending.has("folder")} onClick={() => void run("folder", () => openFolder("exports"))}>
            Open folder
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted">{CSV_HINT}</p>
        {exportError !== null && (
          <p role="alert" className="mt-1 break-words text-xs font-semibold text-bad">
            {exportError}
          </p>
        )}
      </Section>

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1 rounded-md border border-line bg-raised p-2">
        <Fact caption="RECORDING">
          <span
            data-testid="export-recording"
            className={`num overflow-hidden whitespace-pre text-xs ${data?.recording_on ? "font-semibold text-bad" : "text-muted"}`}
          >
            {data?.recording ?? "off"}
          </span>
        </Fact>
        <Fact caption="FOLDER">
          <span className="num break-all text-xs text-ink">{data?.export_dir ?? "—"}</span>
        </Fact>
        <Fact caption="LAST EXPORT">
          <ul data-testid="export-last" className="num break-all text-xs text-ink">
            {(lastExport?.length ? lastExport : ["—"]).map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </Fact>
      </dl>
    </div>
  );
}

export function ExportSheet() {
  return (
    <Sheet id="export" title="Export" width={672}>
      <ExportControls />
    </Sheet>
  );
}
