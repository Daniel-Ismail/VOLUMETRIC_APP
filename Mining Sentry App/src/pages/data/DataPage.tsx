// The Data page: the stored figures as a spreadsheet over the database.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { backend } from "../../backend";
import type { DataFilter, DataTab } from "../../backend/types";
import { Card } from "../../components/Card";
import { withSeparators } from "../../lib/format";
import { usePending } from "../../lib/usePending";
import { ERROR_MS, TOAST_MS } from "../../shell/actions";
import { useApp } from "../../state/store";
import { PageGrid } from "../PageGrid";
import type { Row } from "./cells";
import { copyText, tsvOf } from "./clipboard";
import { ColumnPicker } from "./ColumnPicker";
import { TIME_KEY, loadPicked, savePicked, visibleKeys } from "./columns";
import { DataGrid, type Sort } from "./DataGrid";
import { DataToolbar } from "./DataToolbar";
import { rangeBounds, upToNow, type Bounds, type RangeKey } from "./ranges";
import { RecordingActions } from "./RecordingActions";
import { useDataView, type ViewQuery } from "./useDataView";

const NO_FILTERS: DataFilter[] = [];
/** The store writes once a second: after this long a deleted recording is gone from it (ms). */
const DELETED_MS = 1500;

function toastError(err: unknown) {
  useApp.getState().pushToast(String(err), "bad", ERROR_MS);
}

export function DataPage() {
  const tab = useApp((s) => s.dataTab);
  const unit = useApp((s) => s.settings?.units ?? "mm");
  const tb = useApp((s) => s.settings?.time_base ?? "h");
  const kept = useApp((s) => s.settings?.retention_days);

  const [range, setRange] = useState<RangeKey>("today");
  const [custom, setCustom] = useState<Bounds>({});
  const [now, setNow] = useState(() => new Date());
  // Each tab keeps its own; the newest rows stand first until another sort is chosen.
  const [sorts, setSorts] = useState<Partial<Record<DataTab, Sort | null>>>({});
  const [filtered, setFiltered] = useState<Partial<Record<DataTab, DataFilter[]>>>({});
  const [picked, setPicked] = useState(loadPicked);
  const [pending, run] = usePending<"export">();

  const chosen = sorts[tab];
  const sort = useMemo<Sort | null>(() => (chosen === undefined ? [TIME_KEY[tab], "desc"] : chosen), [chosen, tab]);
  const filters = filtered[tab] ?? NO_FILTERS;
  const query = useMemo<ViewQuery>(
    () => ({
      tab,
      ...rangeBounds(range, now, custom),
      ...(sort && { sort }),
      ...(filters.length > 0 && { filters }),
    }),
    [tab, range, now, custom, sort, filters],
  );
  const view = useDataView(upToNow(query, now));
  const { refresh } = view;
  const visible = useMemo(() => visibleKeys(tab, view.columns, picked), [tab, view.columns, picked]);

  /** The view as of now, read again. */
  const renew = useCallback(() => {
    setNow(new Date());
    refresh();
  }, [refresh]);

  const onSort = useCallback((next: Sort | null) => setSorts((was) => ({ ...was, [tab]: next })), [tab]);
  const onFilter = useCallback(
    (column: string, next: DataFilter[]) =>
      setFiltered((was) => ({ ...was, [tab]: [...(was[tab] ?? []).filter((f) => f.column !== column), ...next] })),
    [tab],
  );

  function onRange(next: RangeKey) {
    // A custom range starts from the bounds of the one before.
    if (next === "custom" && range !== "custom") {
      const { from, to } = rangeBounds(range, now);
      setCustom({ from: from?.substring(0, 16), to: to?.substring(0, 16) });
    }
    setRange(next);
    renew();
  }

  async function copy() {
    const at = visible.map((key) => view.columns.findIndex((c) => c.key === key));
    const rows = view.loadedRows().map((row) => at.map((i) => row[i]));
    const ok = await copyText(tsvOf(at.map((i) => view.columns[i]), rows, unit, tb));
    const app = useApp.getState();
    if (ok) app.pushToast(`Copied ${withSeparators(String(rows.length))} rows`, "ok", TOAST_MS);
    else app.pushToast("Could not copy", "bad", ERROR_MS);
  }

  function exportCsv() {
    return backend()
      .invoke<string>("data_export_csv", { q: query })
      .then((path) => void useApp.getState().pushToast(`Exported to ${path}`, "ok", TOAST_MS))
      .catch(toastError);
  }

  // The recordings deleted a moment ago, which the database may still list.
  const [deleted, setDeleted] = useState<ReadonlySet<Row[number]>>(new Set());
  const later = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(later.current), []);
  const onDeleted = useCallback(
    (id: Row[number]) => {
      setDeleted((was) => new Set(was).add(id));
      renew();
      clearTimeout(later.current);
      later.current = setTimeout(() => {
        setDeleted(new Set());
        renew();
      }, DELETED_MS);
    },
    [renew],
  );
  const rowActions = useCallback(
    (row: Row) => <RecordingActions columns={view.columns} row={row} deleted={deleted} onDeleted={onDeleted} />,
    [view.columns, deleted, onDeleted],
  );

  return (
    <PageGrid className="grid-cols-1 grid-rows-[minmax(0,1fr)]">
      {/* Without its page the card has no maximise button: the grid is the page. */}
      <Card id="grid" title="Data">
        <DataToolbar
          tab={tab}
          onTab={(next) => {
            useApp.getState().setDataTab(next);
            setNow(new Date());
          }}
          range={range}
          onRange={onRange}
          custom={custom}
          onCustom={setCustom}
          columns={view.columns}
          filters={filters}
          onDropFilter={(f) => setFiltered((was) => ({ ...was, [tab]: filters.filter((other) => other !== f) }))}
          sort={sort}
          onDropSort={() => onSort(null)}
          picker={
            <ColumnPicker
              tab={tab}
              columns={view.columns}
              visible={visible}
              unit={unit}
              tb={tb}
              onPick={(keys) => {
                const next = { ...picked, [tab]: keys };
                setPicked(next);
                savePicked(next);
              }}
            />
          }
          unit={unit}
          tb={tb}
          canCopy={view.count !== null && view.count > 0 && view.rowAt(0) !== undefined}
          onCopy={() => void copy()}
          exporting={pending.has("export")}
          onExport={() => void run("export", exportCsv)}
        />
        <DataGrid
          view={view}
          visible={visible}
          sort={sort}
          onSort={onSort}
          filters={filters}
          onFilter={onFilter}
          unit={unit}
          tb={tb}
          rowActions={tab === "recordings" ? rowActions : undefined}
          note={kept === undefined ? undefined : `Seconds are kept ${kept} days; minutes, hours and days are kept.`}
        />
      </Card>
    </PageGrid>
  );
}
