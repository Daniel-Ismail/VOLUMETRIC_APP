// EXPORT: the figures of a period (since reset, the last hour, today, the last 24 hours or the
// whole volume log), its CSV files, the recording of the frames and the export folder. The
// label and the two figure lines come composed from the engine's `export_data`.

import { useEffect, useState, type ReactNode } from "react";
import { backend } from "../backend";
import type { ExportData, Tone } from "../backend/types";
import { Button } from "../components/Button";
import { Section } from "../components/Section";
import { baseName } from "../lib/files";
import { useApp } from "../state/store";
import { PERIODS, type Period } from "./export/periods";

/** The figures are asked for once a second while the panel is open. */
const POLL_MS = 1000;
/** How long a reply and a failure stay (ms). */
const REPLY_MS = 5000;
const ERROR_MS = 6000;
const CSV_HINT = "writes Summary, Minutes, Hours, Days and Settings as CSV files";
const NOTE = "Reports and workbooks are not part of this version";

type Action = "csv" | "record" | "folder";

function toast(text: string, tone: Tone, ms: number) {
  useApp.getState().pushToast(text, tone, ms);
}

/** A caption with its value, as the viewer's info panel. */
function Fact({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-xs font-bold tracking-wide text-muted">{caption}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

export function Export() {
  const [period, setPeriod] = useState<Period>("reset");
  const [data, setData] = useState<ExportData | null>(null);
  const [pending, setPending] = useState<ReadonlySet<Action>>(new Set());
  /** Bumped after a recording command so the RECORDING line follows at once. */
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    let live = true;
    let asking = false;
    function ask() {
      if (asking) return;
      asking = true;
      backend()
        .invoke<ExportData>("export_data", { period })
        .then((d) => {
          if (live) setData(d);
        })
        // A failed poll keeps the figures shown; the next one asks again.
        .catch(() => {})
        .finally(() => {
          asking = false;
        });
    }
    ask();
    const id = setInterval(ask, POLL_MS);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [period, asked]);

  /** Runs an action; its button stays disabled until the command answers. A failure is toasted. */
  async function run(action: Action, work: () => Promise<void>) {
    setPending((p) => new Set(p).add(action));
    try {
      await work();
    } catch (err) {
      toast(String(err), "bad", ERROR_MS);
    } finally {
      setPending((p) => {
        const next = new Set(p);
        next.delete(action);
        return next;
      });
    }
  }

  const csv = () =>
    run("csv", async () => {
      const files = await backend().invoke<string[]>("export_csv", { period });
      toast(files.map(baseName).join(", "), "ok", REPLY_MS);
    });

  // Start or stop follows the snapshot, as CONNECTION does: the polled figures can be a second old.
  const recording = useApp((st) => st.snapshot?.recording ?? false);
  const record = () =>
    run("record", async () => {
      try {
        toast(await backend().invoke<string>(recording ? "recording_stop" : "recording_start"), "ok", REPLY_MS);
      } finally {
        setAsked((n) => n + 1);
      }
    });

  // The folder opening is the feedback: only a failure is toasted.
  const folder = () =>
    run("folder", async () => {
      await backend().invoke<string>("open_folder", { kind: "exports" });
    });

  // The figures of an earlier period are not shown under the new one.
  const shown = data?.period === period ? data : null;

  return (
    <div className="flex min-h-full min-w-[640px] flex-col gap-2 p-2">
      <h2 className="text-lg font-bold leading-7 tracking-wide text-brand [-webkit-text-stroke:0.6px_var(--color-console)] [paint-order:stroke_fill]">
        EXPORT
      </h2>

      <Section title="PERIOD">
        <div className="grid grid-cols-5 gap-2">
          {PERIODS.map(({ key, title, description }) => (
            <Button
              key={key}
              variant={key === period ? "primary" : "normal"}
              aria-pressed={key === period}
              aria-label={`${title} ${description}`}
              onClick={() => setPeriod(key)}
              className="flex-col !gap-0 py-1"
            >
              <span>{title}</span>
              <span className="font-normal opacity-80">{description}</span>
            </Button>
          ))}
        </div>
        <p data-testid="export-label" className="mt-1 whitespace-pre text-xs text-muted">
          {shown?.label ?? ""}
        </p>
        <p className="num overflow-hidden whitespace-pre text-sm font-bold text-ink">{shown?.line1 ?? ""}</p>
        <p className="num overflow-hidden whitespace-pre text-xs text-muted">{shown?.line2 ?? ""}</p>
      </Section>

      <Section title="ACTIONS">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={pending.has("csv")} onClick={() => void csv()}>
            CSV
          </Button>
          <span className="mr-auto text-xs text-muted">{CSV_HINT}</span>
          <Button variant={recording ? "bad" : "normal"} disabled={pending.has("record")} onClick={() => void record()}>
            {recording ? "■  STOP RECORDING" : "●  RECORD"}
          </Button>
          <Button disabled={pending.has("folder")} onClick={() => void folder()}>
            OPEN FOLDER
          </Button>
        </div>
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
        <Fact caption="NOTE">
          <span className="text-xs text-muted">{NOTE}</span>
        </Fact>
      </dl>
    </div>
  );
}
