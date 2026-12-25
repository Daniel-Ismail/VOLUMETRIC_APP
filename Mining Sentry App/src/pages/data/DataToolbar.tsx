// What stands over the data grid: the tabs, the time range, the filters and the sort in force,
// and the menus and buttons of the view.

import { X } from "lucide-react";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import type { DataColumn, DataFilter, DataTab, Settings } from "../../backend/types";
import { Button } from "../../components/Button";
import { Chip } from "../../components/Chip";
import { Menu, MenuItem } from "../../components/Menu";
import { FIELD_CLASS } from "../../components/NumberField";
import { UNIT_ORDER, type TimeBase, type Unit } from "../../lib/units";
import { sendSettings } from "../../panels/sendSettings";
import { columnTitle } from "./cells";
import { TABS } from "./columns";
import type { Sort } from "./DataGrid";
import { filterText } from "./filters";
import { RANGES, type Bounds, type RangeKey } from "./ranges";

export interface DataToolbarProps {
  tab: DataTab;
  onTab(tab: DataTab): void;
  range: RangeKey;
  onRange(range: RangeKey): void;
  /** The bounds of the range "custom". */
  custom: Bounds;
  onCustom(custom: Bounds): void;
  columns: readonly DataColumn[];
  filters: readonly DataFilter[];
  onDropFilter(filter: DataFilter): void;
  sort: Sort | null;
  onDropSort(): void;
  /** The column picker. */
  picker: ReactNode;
  unit: Unit;
  tb: TimeBase;
  /** Rows are in that can be copied. */
  canCopy: boolean;
  onCopy(): void;
  /** The view has rows, or they are not counted yet. */
  canExport: boolean;
  exporting: boolean;
  onExport(): void;
}

export function DataToolbar({
  tab, onTab, range, onRange, custom, onCustom, columns, filters, onDropFilter, sort, onDropSort, picker, unit, tb,
  canCopy, onCopy, canExport, exporting, onExport,
}: DataToolbarProps) {
  const byKey = (key: string) => columns.find((c) => c.key === key);
  const sorted = sort && byKey(sort[0]);
  return (
    <div className="flex shrink-0 flex-col gap-2">
      <Tabs tab={tab} onTab={onTab} />
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Range" className="flex flex-wrap gap-1">
          {RANGES.map(({ key, label }) => (
            <Button
              key={key}
              variant="quiet"
              aria-pressed={key === range}
              className={`px-2! ${key === range ? "bg-accent-soft! text-accent!" : "text-ink-2!"}`}
              onClick={() => onRange(key)}
            >
              {label}
            </Button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          {picker}
          <UnitsMenu unit={unit} tb={tb} />
          <Button disabled={!canCopy} onClick={onCopy}>Copy</Button>
          <Button variant="primary" disabled={!canExport || exporting} onClick={onExport}>Export CSV</Button>
        </div>
      </div>
      <div className="flex min-h-8 flex-wrap items-center gap-x-2">
        {range === "custom" && (
          <>
            <DateField label="From" value={custom.from} onChange={(from) => onCustom({ ...custom, from })} />
            <DateField label="To" value={custom.to} onChange={(to) => onCustom({ ...custom, to })} />
          </>
        )}
        {filters.map((f) => {
          const column = byKey(f.column);
          return (
            column && (
              <Chip
                key={`${f.column} ${f.op}`}
                tone="accent"
                title="Remove the filter"
                icon={<X size={12} strokeWidth={2} aria-hidden="true" className="shrink-0" />}
                text={filterText(f, column, unit, tb)}
                onClick={() => onDropFilter(f)}
              />
            )
          );
        })}
        {sorted && (
          <Chip
            tone="ink"
            title="Remove the sort"
            icon={<X size={12} strokeWidth={2} aria-hidden="true" className="shrink-0" />}
            text={`Sort: ${columnTitle(sorted, unit, tb)} ${sort[1] === "asc" ? "↑" : "↓"}`}
            onClick={onDropSort}
          />
        )}
      </div>
    </div>
  );
}

/** The arrows go round the tabs; Tab goes past them. */
function Tabs({ tab, onTab }: Pick<DataToolbarProps, "tab" | "onTab">) {
  function keys(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    const at = (TABS.findIndex((t) => t.key === tab) + step + TABS.length) % TABS.length;
    onTab(TABS[at].key);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[at].focus();
  }
  return (
    <div role="tablist" aria-label="Tables" onKeyDown={keys} className="flex gap-2 border-b border-line">
      {TABS.map(({ key, label }) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={key === tab}
          tabIndex={key === tab ? 0 : -1}
          onClick={() => onTab(key)}
          className={`-mb-px min-h-8 border-b-2 px-3 text-sm font-semibold transition-colors duration-150 ${
            key === tab ? "border-accent text-accent" : "border-transparent text-muted hover:text-ink"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

const BASES: readonly { value: Settings["time_base"]; label: string }[] = [
  { value: "min", label: "per min" },
  { value: "h", label: "per hour" },
];

/** The display unit and the time base, the same settings as on the Settings page. */
function UnitsMenu({ unit, tb }: { unit: Unit; tb: TimeBase }) {
  return (
    <Menu label={`Units ${unit}, ${BASES.find((b) => b.value === tb)!.label}`}>
      {UNIT_ORDER.map((u) => (
        <MenuItem key={u} checked={u === unit} onSelect={() => void sendSettings({ units: u })}>{u}</MenuItem>
      ))}
      <hr className="border-line" />
      {BASES.map((b) => (
        <MenuItem key={b.value} checked={b.value === tb} onSelect={() => void sendSettings({ time_base: b.value })}>
          {b.label}
        </MenuItem>
      ))}
    </Menu>
  );
}

/** A year typed digit by digit passes through 0002, 0020 and 0202: those are no dates meant. */
const YEAR_MIN = "1970";
/** Keeps the year to four digits. */
const LAST_DATE = "9999-12-31T23:59";

/**
 * A local date and time; empty is no bound. The field reports a date after every part typed, so
 * it is taken on ENTER or on leaving the field, and only when it is complete.
 */
function DateField({ label, value = "", onChange }: { label: string; value?: string; onChange(value: string): void }) {
  const [text, setText] = useState(value);

  function commit(field: HTMLInputElement) {
    // A field with a part missing has no value and says that its text is no date.
    if (field.validity.badInput || (text !== "" && text < YEAR_MIN)) setText(value);
    else if (text !== value) onChange(text);
  }

  return (
    <label className="flex items-center gap-2 text-xs font-semibold text-muted">
      {label}
      <input
        type="datetime-local"
        value={text}
        max={LAST_DATE}
        onChange={(e) => setText(e.target.value)}
        onBlur={(e) => commit(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit(e.currentTarget);
          if (e.key === "Escape") setText(value);
        }}
        className={FIELD_CLASS}
      />
    </label>
  );
}
