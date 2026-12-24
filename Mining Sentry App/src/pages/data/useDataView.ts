// A view of the stored data: its columns, count and totals, and its rows in pages of 500 that
// are read as they are asked for.

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { backend } from "../../backend";
import type { DataColumn, DataPage, DataQuery, DataTab } from "../../backend/types";
import { ERROR_MS } from "../../shell/actions";
import { useApp } from "../../state/store";
import type { Row } from "./cells";

/** Rows of a page. */
export const PAGE_ROWS = 500;
/** The most reads on their way at a time. */
const READS_MAX = 2;

export type ViewQuery = Omit<DataQuery, "offset" | "limit">;

export interface DataView {
  /** The columns of the tab; none until a first page of it is in. */
  columns: DataColumn[];
  /** The rows of the whole view; null until counted. */
  count: number | null;
  /** One value per column, null for a column without a total; null until worked out. */
  totals: Row | null;
  /** Row `i` of the view; undefined while its page is not in. */
  rowAt(i: number): Row | undefined;
  /**
   * The rows `from` to `to` (inclusive) are in view: their pages that are not in or on their way
   * are read next. Pages still waiting that are no longer near the view are not read.
   */
  ensure(from: number, to: number): void;
  /** A read is on its way. */
  loading: boolean;
  error: string | null;
  /** The rows of the pages that are in, in the view's order. */
  loadedRows(): Row[];
  /** How many rows those are. */
  loaded: number;
}

/** What is read of one query. */
interface Reading {
  query: ViewQuery;
  count: number | null;
  totals: Row | null;
  pages: Map<number, Row[]>;
  /** The first and the last page in view. */
  view: [first: number, last: number];
  /** The reads waiting, on their way or answered, by name: none is made twice. */
  asked: Set<string>;
  answered: number;
  error: string | null;
  /** Another query took its place: answers are ignored. */
  stopped: boolean;
}

interface Read {
  of: Reading;
  name: string;
  /** The page read; undefined for the count and the totals. */
  page?: number;
  cmd: string;
  q: DataQuery;
  take(answer: never): void;
}

function newReading(query: ViewQuery): Reading {
  return { query, count: null, totals: null, pages: new Map(), view: [0, 0], asked: new Set(), answered: 0, error: null, stopped: false };
}

/** The page is in view or next to it. */
function isNear(page: number, [first, last]: Reading["view"]): boolean {
  return page >= first - 1 && page <= last + 1;
}

const NO_COLUMNS: DataColumn[] = [];

function rowsIn(of: Reading): number {
  let n = 0;
  for (const rows of of.pages.values()) n += rows.length;
  return n;
}

/** Reads the view of `query`, again when it changes; `refresh` reads the same view afresh. */
export function useDataView(query: ViewQuery): DataView & { refresh(): void } {
  const key = JSON.stringify(query);
  const [revision, refresh] = useReducer((n: number) => n + 1, 0);
  const reading = useMemo(() => newReading(JSON.parse(key) as ViewQuery), [key, revision]);
  const [version, redraw] = useReducer((n: number) => n + 1, 0);
  const work = useRef({ running: 0, queue: [] as Read[] });
  // The columns of a tab stay while another view of it is read, and when the tab is left.
  const [known, setKnown] = useState<Partial<Record<DataTab, DataColumn[]>>>({});

  const pump = useCallback(() => {
    const w = work.current;
    while (w.running < READS_MAX && w.queue.length > 0) {
      const read = w.queue.shift()!;
      const { of } = read;
      if (read.page !== undefined && !isNear(read.page, of.view)) {
        // Scrolled past: asked for again if the view returns to it.
        of.asked.delete(read.name);
        continue;
      }
      w.running += 1;
      void backend()
        .invoke<never>(read.cmd, { q: read.q })
        .then(
          (answer) => {
            if (!of.stopped) read.take(answer);
          },
          (err: unknown) => {
            if (of.stopped || of.error !== null) return;
            of.error = String(err);
            useApp.getState().pushToast(`Could not read the data: ${of.error}`, "bad", ERROR_MS);
          },
        )
        .finally(() => {
          w.running -= 1;
          of.answered += 1;
          if (!of.stopped) redraw();
          pump();
        });
    }
  }, []);

  const pageRead = useCallback(
    (of: Reading, page: number): Read => ({
      of,
      name: `page ${page}`,
      page,
      cmd: "data_query",
      q: { ...of.query, offset: page * PAGE_ROWS, limit: PAGE_ROWS },
      take: ({ columns, rows }: DataPage) => {
        of.pages.set(page, rows);
        const { tab } = of.query;
        setKnown((was) =>
          JSON.stringify(was[tab]) === JSON.stringify(columns) ? was : { ...was, [tab]: columns },
        );
      },
    }),
    [],
  );

  useEffect(() => {
    const { query: q } = reading;
    reading.stopped = false;
    const reads: Read[] = [
      pageRead(reading, 0),
      { of: reading, name: "count", cmd: "data_count", q, take: (n: number) => void (reading.count = n) },
      { of: reading, name: "totals", cmd: "data_totals", q, take: (row: Row) => void (reading.totals = row) },
    ];
    for (const read of reads) {
      if (reading.asked.has(read.name)) continue;
      reading.asked.add(read.name);
      work.current.queue.push(read);
    }
    pump();
    return () => {
      reading.stopped = true;
      // What waits is not read any more, and may be asked for again.
      const w = work.current;
      for (const read of w.queue) if (read.of === reading) reading.asked.delete(read.name);
      w.queue = w.queue.filter((read) => read.of !== reading);
    };
  }, [reading, pageRead, pump]);

  const ensure = useCallback(
    (from: number, to: number) => {
      if (reading.stopped) return;
      const end = reading.count === null ? to : Math.min(to, reading.count - 1);
      const first = Math.floor(Math.max(from, 0) / PAGE_ROWS);
      const last = Math.floor(end / PAGE_ROWS);
      reading.view = [first, last];
      const w = work.current;
      const inView = ({ of, page }: Read) =>
        of === reading && page !== undefined && page >= first && page <= last;
      const wanted = w.queue.filter(inView);
      let added = false;
      for (let page = first; page <= last; page++) {
        const read = pageRead(reading, page);
        if (reading.asked.has(read.name)) continue;
        reading.asked.add(read.name);
        wanted.push(read);
        added = true;
      }
      if (wanted.length === 0) return;
      // The newest request goes before all that waits, its pages from the top down.
      wanted.sort((a, b) => a.page! - b.page!);
      w.queue = [...wanted, ...w.queue.filter((read) => !inView(read))];
      pump();
      if (added) redraw();
    },
    [reading, pageRead, pump],
  );

  const columns = known[query.tab] ?? NO_COLUMNS;
  return useMemo(
    () => ({
      columns,
      count: reading.count,
      totals: reading.totals,
      rowAt: (i: number) => reading.pages.get(Math.floor(i / PAGE_ROWS))?.[i % PAGE_ROWS],
      ensure,
      loading: reading.asked.size === 0 || reading.answered < reading.asked.size,
      error: reading.error,
      loadedRows: () => [...reading.pages.keys()].sort((a, b) => a - b).flatMap((page) => reading.pages.get(page)!),
      loaded: rowsIn(reading),
      refresh,
    }),
    // `version` counts the answers written into `reading`.
    [reading, version, columns, ensure],
  );
}
