// The rows of a view as a spreadsheet: a header that sorts and filters, the time column kept in
// view, the totals below. Only the rows in view are drawn, and read as they come into it.

import {
  columnPinningFeature, columnVisibilityFeature, createColumnHelper, tableFeatures, useTable,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, ListFilter } from "lucide-react";
import { memo, useEffect, useMemo, useRef, type ReactNode } from "react";
import type { DataColumn, DataFilter, DataQuery } from "../../backend/types";
import { Chip } from "../../components/Chip";
import { Menu } from "../../components/Menu";
import { withSeparators } from "../../lib/format";
import type { TimeBase, Unit } from "../../lib/units";
import { WARN_KEY, columnTitle, formatCell, formatTotal, isFigure, type Row } from "./cells";
import { columnWidth } from "./columns";
import { FilterPopover } from "./FilterPopover";
import { ROW_PX, shownRows, useBase } from "./tall";
import type { DataView } from "./useDataView";

export type Sort = NonNullable<DataQuery["sort"]>;

export interface DataGridProps {
  view: DataView;
  /** The keys of the columns shown, the one kept in view first. */
  visible: string[];
  sort: Sort | null;
  onSort(sort: Sort | null): void;
  filters?: readonly DataFilter[];
  /** Takes the filters of one column; none takes them off. */
  onFilter(column: string, filters: DataFilter[]): void;
  unit: Unit;
  tb: TimeBase;
  /** What can be done with a row, in a last column of its own. */
  rowActions?(row: Row): ReactNode;
  /** The text at the right of the footer. */
  note?: string;
}

interface Meta {
  column: DataColumn;
  /** Where the column's values stand in a row. */
  index: number;
  title: string;
  width: number;
}

// Sorting and filtering are the database's: the table only knows which columns there are,
// which of them show, and that the first stays in view.
const FEATURES = tableFeatures({ columnVisibilityFeature, columnPinningFeature, columnMeta: {} as Meta });
const HELPER = createColumnHelper<typeof FEATURES, Row>();
const NO_ROWS: Row[] = [];
const NO_FILTERS: readonly DataFilter[] = [];

const ACTIONS_WIDTH = 208;
/** Rows drawn above and below those in view. */
const OVERSCAN = 10;

const HEAD_CELL = "h-9 border-b border-line bg-surface p-0 text-xs font-semibold text-ink-2";
const PINNED = "sticky left-0 border-r border-line";
const PINNED_END = "sticky right-0 border-l border-line";

export function DataGrid({
  view, visible, sort, onSort, filters = NO_FILTERS, onFilter, unit, tb, rowActions, note,
}: DataGridProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const columns = useMemo(
    () =>
      view.columns.map((column, index) => {
        const title = columnTitle(column, unit, tb);
        return HELPER.accessor((row): unknown => row[index], {
          id: column.key,
          header: title,
          meta: { column, index, title, width: columnWidth(column, title, unit) },
        });
      }),
    [view.columns, unit, tb],
  );
  const state = useMemo(
    () => ({
      columnVisibility: Object.fromEntries(view.columns.map((c) => [c.key, visible.includes(c.key)])),
      columnPinning: { start: visible.filter((_, i) => i === 0), end: [] },
    }),
    [view.columns, visible],
  );
  const table = useTable({ features: FEATURES, columns, data: NO_ROWS, state });
  const headers = table.getHeaderGroups().flatMap((group) => group.headers);
  // One list for all rows, so that a row is only drawn again when something in it changes.
  const shape = headers.map((h) => h.column.id).join();
  // `shape` and `columns` say everything the list is made of.
  const metas = useMemo(() => headers.map((h) => h.column.columnDef.meta!), [shape, columns]);

  const count = view.count ?? 0;
  const base = useBase(scroller, view.count);
  const virtualizer = useVirtualizer({
    count: shownRows(count),
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_PX,
    overscan: OVERSCAN,
  });
  const items = virtualizer.getVirtualItems();
  const first = items.length > 0 ? items[0].index + base : -1;
  const last = items.length > 0 ? items[items.length - 1].index + base : -1;
  const { ensure } = view;
  useEffect(() => {
    if (first >= 0) ensure(first, last);
  }, [ensure, first, last]);

  const above = items.length > 0 ? items[0].start : 0;
  const below = items.length > 0 ? virtualizer.getTotalSize() - items[items.length - 1].end : 0;
  // Texts and times alone have nothing to add up.
  const totalled = view.columns.some((c) => c.agg !== "none");
  const span = metas.length + (rowActions ? 1 : 0);
  const width = metas.reduce((sum, m) => sum + m.width, rowActions ? ACTIONS_WIDTH : 0);

  if (view.error !== null) {
    return <p role="alert" className="p-2 text-base text-bad">{`Could not read the data: ${view.error}`}</p>;
  }
  return (
    <>
      <div
        ref={scroller}
        role="group"
        aria-label="Rows"
        tabIndex={0}
        className="isolate min-h-0 flex-1 overflow-auto rounded-md border border-line"
      >
        {/* The header lies over the totals: the box of a filter hangs from it. */}
        {metas.length > 0 && (
          <table
            role="grid"
            aria-rowcount={count + (totalled ? 2 : 1)}
            aria-busy={view.loading}
            style={{ width }}
            className="min-w-full table-fixed border-separate border-spacing-0 text-sm"
          >
            <colgroup>
              {metas.map((m) => <col key={m.column.key} style={{ width: m.width }} />)}
              {rowActions && <col style={{ width: ACTIONS_WIDTH }} />}
            </colgroup>
            <thead className="sticky top-0 z-30">
              <tr role="row" aria-rowindex={1}>
                {metas.map((m, i) => (
                  <HeaderCell
                    key={m.column.key}
                    meta={m}
                    pinned={i === 0}
                    direction={sort?.[0] === m.column.key ? sort[1] : null}
                    onSort={onSort}
                    filters={filters}
                    onFilter={onFilter}
                    unit={unit}
                    tb={tb}
                  />
                ))}
                {rowActions && <th role="columnheader" className={`${HEAD_CELL} ${PINNED_END} px-3 text-left`}>Actions</th>}
              </tr>
            </thead>
            <tbody>
              <Spacer height={above} span={span} />
              {items.map((item) => (
                <GridRow
                  key={item.key}
                  index={item.index + base}
                  row={view.rowAt(item.index + base)}
                  metas={metas}
                  unit={unit}
                  tb={tb}
                  rowActions={rowActions}
                />
              ))}
              <Spacer height={below} span={span} />
            </tbody>
            {totalled && count > 0 && (
              <tfoot className="sticky bottom-0 z-20">
                <tr role="row" aria-rowindex={count + 2}>
                  {metas.map((m, i) => (
                    <td
                      key={m.column.key}
                      role="gridcell"
                      className={`h-9 truncate border-t border-line bg-line-soft font-semibold text-ink ${cellSide(m.column)} ${
                        i === 0 ? PINNED : "num"
                      }`}
                    >
                      {i === 0 ? "Totals" : view.totals && formatTotal(view.totals[m.index], m.column, unit, tb)}
                    </td>
                  ))}
                  {rowActions && <td role="gridcell" className={`${PINNED_END} border-t border-line bg-line-soft`} />}
                </tr>
              </tfoot>
            )}
          </table>
        )}
        {view.count === 0 && <p className="sticky left-0 w-fit p-3 text-sm text-muted">No rows</p>}
      </div>
      <footer className="flex shrink-0 flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-muted">
        <span role="status">
          {view.count === null
            ? "Reading the data"
            : `Showing ${withSeparators(String(view.loaded))} of ${withSeparators(String(count))} rows`}
        </span>
        {note && <span>{note}</span>}
      </footer>
    </>
  );
}

/** Figures end where their title does, before the filter button. */
function cellSide(column: DataColumn): string {
  return isFigure(column) ? "pr-8 pl-2 text-right" : "px-3 text-left";
}

/** Stands for the rows above or below those drawn. */
function Spacer({ height, span }: { height: number; span: number }) {
  if (height <= 0) return null;
  return (
    <tr aria-hidden="true">
      <td colSpan={span} style={{ height }} className="p-0" />
    </tr>
  );
}

/** What a click on the title asks for: ascending, descending, then no sort. */
function nextSort(key: string, direction: Sort[1] | null): Sort | null {
  if (direction === null) return [key, "asc"];
  return direction === "asc" ? [key, "desc"] : null;
}

const HeaderCell = memo(function HeaderCell({
  meta: { column, title }, pinned, direction, onSort, filters, onFilter, unit, tb,
}: {
  meta: Meta;
  pinned: boolean;
  direction: Sort[1] | null;
  onSort: DataGridProps["onSort"];
  filters: readonly DataFilter[];
  onFilter: DataGridProps["onFilter"];
  unit: Unit;
  tb: TimeBase;
}) {
  const own = filters.filter((f) => f.column === column.key);
  const Arrow = direction === "desc" ? ArrowDown : ArrowUp;
  return (
    <th
      role="columnheader"
      aria-sort={direction === null ? "none" : direction === "asc" ? "ascending" : "descending"}
      className={`${HEAD_CELL} ${pinned ? `${PINNED} z-10` : ""}`}
    >
      <div className="flex items-center">
        <button
          type="button"
          title={title}
          onClick={() => onSort(nextSort(column.key, direction))}
          className={`flex h-8 min-w-0 flex-1 items-center gap-1 rounded-sm transition-colors duration-150 hover:text-accent ${
            isFigure(column) ? "justify-end pl-2" : "pl-3"
          }`}
        >
          {direction !== null && isFigure(column) && <Arrow size={12} strokeWidth={2} aria-hidden="true" className="shrink-0 text-accent" />}
          <span className="truncate">{title}</span>
          {direction !== null && !isFigure(column) && <Arrow size={12} strokeWidth={2} aria-hidden="true" className="shrink-0 text-accent" />}
        </button>
        <Menu
          label={`Filter ${title}`}
          align={pinned ? "left" : "right"}
          icon={
            <span className="relative">
              <ListFilter size={14} strokeWidth={1.7} aria-hidden="true" />
              {own.length > 0 && <span data-active className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-accent" />}
            </span>
          }
        >
          <FilterPopover
            column={column}
            filters={own}
            unit={unit}
            tb={tb}
            onApply={(next) => onFilter(column.key, next)}
          />
        </Menu>
      </div>
    </th>
  );
});

const GridRow = memo(function GridRow({ index, row, metas, unit, tb, rowActions }: {
  index: number;
  /** Undefined while its page is not in. */
  row: Row | undefined;
  metas: Meta[];
  unit: Unit;
  tb: TimeBase;
  rowActions?: DataGridProps["rowActions"];
}) {
  // Solid faces: the pinned cells lie over the others.
  const face = `h-[34px] border-b border-line-soft group-hover:bg-accent-soft ${index % 2 === 1 ? "bg-bg" : "bg-surface"}`;
  return (
    <tr role="row" aria-rowindex={index + 2} className="group">
      {metas.map(({ column, index: at }, i) => {
        const text = row && formatCell(row[at], column, unit, tb);
        const mono = column.kind !== "text" && column.kind !== "flag";
        return (
          <td
            key={column.key}
            role="gridcell"
            title={column.kind === "text" ? text : undefined}
            className={`${face} truncate py-0 ${cellSide(column)} ${mono ? "num" : ""} ${i === 0 ? `${PINNED} z-10` : ""} ${
              row ? "text-ink" : "text-muted"
            }`}
          >
            {text === undefined ? "…" : column.key === WARN_KEY && text !== "" ? <Warned text={text} /> : text}
          </td>
        );
      })}
      {rowActions && <td role="gridcell" className={`${face} ${PINNED_END} px-2 py-0`}>{row && rowActions(row)}</td>}
    </tr>
  );
});

/** A chip for each warning of a second. */
function Warned({ text }: { text: string }) {
  return (
    <span className="flex gap-1">
      {text.split(", ").map((t) => <Chip key={t} text={t} tone="warn" />)}
    </span>
  );
}
