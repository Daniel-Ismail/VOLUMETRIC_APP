// The last warnings from the database: when each began and ended, how long it was in force.

import { useEffect, useState } from "react";
import type { DataColumn } from "../../backend/types";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { durationText, withSeparators } from "../../lib/format";
import { useApp } from "../../state/store";
import type { Row } from "../data/cells";
import { useDataView, type ViewQuery } from "../data/useDataView";
import { keysText } from "./warnings";

/** The most rows listed; the Data page has them all. */
const ROWS_MAX = 200;
const QUERY: ViewQuery = { tab: "warnings", sort: ["began", "desc"] };
const TICK_MS = 1000;
/** After this long the store has written that a warning began or ended, on a slow USB stick too (ms). */
const STORED_MS = 6000;

/** A row of the log; `ended` is null while the warning is in force. */
interface Entry {
  began: string;
  ended: string | null;
  seconds: number;
  text: string;
}

function entryOf(columns: readonly DataColumn[], row: Row): Entry {
  const at = (key: string) => row[columns.findIndex((c) => c.key === key)] ?? null;
  const ended = at("ended");
  return {
    began: String(at("began") ?? ""),
    ended: ended === null ? null : String(ended),
    seconds: Number(at("duration_s")),
    text: String(at("text") ?? ""),
  };
}

/** The seconds from a stored local time "2026-12-24 09:02:07" to `nowMs`. */
function secondsSince(stored: string, nowMs: number): number {
  return (nowMs - new Date(stored.replace(" ", "T")).getTime()) / 1000;
}

/** The time, read again every second while `on`. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [on]);
  return now;
}

/**
 * Calls `refresh` once the store has written what came just before the log was opened, and again
 * after each change of the warnings in force. A change starts the wait again, so that the one
 * reading has them all.
 */
function useRefreshOnChange(refresh: () => void) {
  const keys = useApp((s) => (s.snapshot ? keysText(s.snapshot.warnings.active) : null));
  useEffect(() => {
    const timer = setTimeout(refresh, STORED_MS);
    return () => clearTimeout(timer);
  }, [keys, refresh]);
}

/** The log's rows and how many there are in all; while it is read again, or cannot be, those of before. */
function useLog() {
  const view = useDataView(QUERY);
  const { ensure, refresh } = view;
  const [log, setLog] = useState<{ rows: Row[]; count: number } | null>(null);
  useEffect(() => ensure(0, ROWS_MAX), [ensure]);
  useRefreshOnChange(refresh);
  useEffect(() => {
    const { count } = view;
    if (count === null || (count > 0 && view.rowAt(0) === undefined)) return;
    setLog({ rows: view.loadedRows().filter((_, i) => i < ROWS_MAX), count });
  }, [view]);
  return { columns: view.columns, error: view.error, rows: log?.rows ?? [], count: log?.count ?? null };
}

export function WarningLog({ className = "" }: { className?: string }) {
  const { columns, rows, count, error } = useLog();
  const entries = rows.map((row) => entryOf(columns, row));
  const failure = error === null ? null : `Could not read the data: ${error}`;
  // The window of the Alerts page has no Data page to turn to.
  const inPageWindow = useApp((s) => s.windowPage !== null);
  const now = useNow(entries.some((e) => e.ended === null));

  function openInData() {
    const app = useApp.getState();
    app.setDataTab("warnings");
    app.setPage("data");
  }

  return (
    <Card
      id="log"
      page="alerts"
      title="Past warnings"
      className={className}
      actions={
        !inPageWindow && (
          <Button variant="quiet" className="text-accent!" onClick={openInData}>
            Open in Data
          </Button>
        )
      }
    >
      {failure !== null && count === null ? (
        <p role="alert" className="text-sm text-bad">{failure}</p>
      ) : (
        <>
          <div
            role="group"
            aria-label="Past warnings"
            tabIndex={0}
            className="min-h-0 flex-1 overflow-auto rounded-md border border-line"
          >
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead className="sticky top-0 z-10">
                <tr className="[&>th]:h-8 [&>th]:border-b [&>th]:border-line [&>th]:bg-line-soft [&>th]:px-2 [&>th]:text-left [&>th]:text-xs [&>th]:font-semibold [&>th]:text-ink-2">
                  <th scope="col">Began</th>
                  <th scope="col">Ended</th>
                  <th scope="col" className="text-right!">Duration</th>
                  <th scope="col" className="w-full">Warning</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e, i) => (
                  <tr
                    key={i}
                    className="even:bg-bg [&>td]:h-8 [&>td]:border-b [&>td]:border-line-soft [&>td]:px-2 [&>td]:py-1"
                  >
                    <td className="num whitespace-nowrap text-xs">{e.began}</td>
                    <td className="num whitespace-nowrap text-xs">{e.ended ?? "now"}</td>
                    <td className="num text-right text-xs whitespace-nowrap">
                      {durationText(e.ended === null ? secondsSince(e.began, now) : e.seconds)}
                    </td>
                    <td className="whitespace-pre-wrap">{e.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {count === 0 && <p className="p-3 text-sm text-muted">No past warnings</p>}
          </div>
          <footer className="flex shrink-0 flex-wrap justify-between gap-x-4 text-xs text-muted">
            <span role="status">
              {count === null ? "Reading the data" : `Showing ${entries.length} of ${withSeparators(String(count))}`}
            </span>
            {failure !== null && <span role="alert" className="text-bad">{failure}</span>}
          </footer>
        </>
      )}
    </Card>
  );
}
