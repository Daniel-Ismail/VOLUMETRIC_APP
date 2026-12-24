// The filter of one column, in the box under its header.

import { useState, type FormEvent, type ReactNode } from "react";
import type { DataColumn, DataFilter } from "../../backend/types";
import { Button } from "../../components/Button";
import { useCloseMenu } from "../../components/Menu";
import { FIELD_CLASS, parseNumber } from "../../components/NumberField";
import type { TimeBase, Unit } from "../../lib/units";
import { WARN_KEY, columnTitle } from "./cells";
import { choicesOf, containsText, filterForm, isChosen, numberText, storedNumber, warnNeedle } from "./filters";

export interface FilterPopoverProps {
  column: DataColumn;
  /** The filters in force on this column. */
  filters: readonly DataFilter[];
  unit: Unit;
  tb: TimeBase;
  /** Takes the column's filters; none takes them off. */
  onApply(filters: DataFilter[]): void;
}

export function FilterPopover(props: FilterPopoverProps) {
  switch (filterForm(props.column)) {
    case "choices":
      return <ChoicesFilter {...props} />;
    case "range":
      return <RangeFilter {...props} />;
    case "text":
      return <TextFilter {...props} />;
  }
}

/** The form around the fields: Enter applies. `read` gives null when the fields cannot be read. */
function FilterForm({ read, onApply, children }: {
  read(): DataFilter[] | null;
  onApply(filters: DataFilter[]): void;
  children: ReactNode;
}) {
  const close = useCloseMenu();
  function submit(e: FormEvent) {
    e.preventDefault();
    const filters = read();
    if (filters === null) return;
    close();
    onApply(filters);
  }
  return (
    <form onSubmit={submit} className="flex w-56 flex-col gap-3 p-1 text-left font-normal">
      {children}
      <div className="flex justify-end gap-2">
        <Button
          onClick={() => {
            close();
            onApply([]);
          }}
        >
          Clear
        </Button>
        <Button type="submit" variant="primary">Apply</Button>
      </div>
    </form>
  );
}

function Field({ label, text, onText, bad = false }: {
  label: string;
  text: string;
  onText(text: string): void;
  bad?: boolean;
}) {
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="text-xs font-semibold tracking-wide text-muted">{label}</span>
      <input
        type="text"
        value={text}
        aria-invalid={bad || undefined}
        onChange={(e) => onText(e.target.value)}
        className={`${FIELD_CLASS} w-full aria-invalid:border-bad`}
      />
    </label>
  );
}

function RangeFilter({ column, filters, unit, tb, onApply }: FilterPopoverProps) {
  const start = (op: "min" | "max") => numberText(filters.find((f) => f.op === op)?.value, column, unit, tb);
  const [texts, setTexts] = useState({ min: start("min"), max: start("max") });
  const [refused, setRefused] = useState(false);
  const bad = (text: string) => Number.isNaN(parseNumber(text));

  function read(): DataFilter[] | null {
    if (bad(texts.min) || bad(texts.max)) {
      setRefused(true);
      return null;
    }
    return (["min", "max"] as const).flatMap((op) => {
      const typed = parseNumber(texts[op]);
      return typed === null ? [] : [{ column: column.key, op, value: storedNumber(typed, column, unit, tb) }];
    });
  }

  return (
    <FilterForm read={read} onApply={onApply}>
      <p className="text-xs text-muted">{columnTitle(column, unit, tb)}</p>
      <div className="flex gap-2">
        <Field label="Min" text={texts.min} bad={refused && bad(texts.min)} onText={(min) => setTexts({ ...texts, min })} />
        <Field label="Max" text={texts.max} bad={refused && bad(texts.max)} onText={(max) => setTexts({ ...texts, max })} />
      </div>
    </FilterForm>
  );
}

function TextFilter({ column, filters, onApply }: FilterPopoverProps) {
  const [text, setText] = useState(containsText(filters.find((f) => f.op === "contains")?.value, column));
  function read(): DataFilter[] {
    const value = column.key === WARN_KEY ? warnNeedle(text) : text.trim();
    return value === "" ? [] : [{ column: column.key, op: "contains", value }];
  }
  return (
    <FilterForm read={read} onApply={onApply}>
      <Field label="Contains" text={text} onText={setText} />
    </FilterForm>
  );
}

function ChoicesFilter({ column, filters, onApply }: FilterPopoverProps) {
  const choices = choicesOf(column) ?? [];
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    () => new Set(choices.filter((c) => isChosen(c, filters)).map((c) => c.label)),
  );
  function toggle(label: string) {
    const next = new Set(chosen);
    if (!next.delete(label)) next.add(label);
    setChosen(next);
  }
  function read(): DataFilter[] {
    const value = choices.filter((c) => chosen.has(c.label)).flatMap((c) => c.values);
    if (column.kind === "flag") value.sort();
    return value.length === 0 ? [] : [{ column: column.key, op: "in", value }];
  }
  return (
    <FilterForm read={read} onApply={onApply}>
      <div className="flex flex-col">
        {choices.map(({ label }) => (
          <Check key={label} label={label} checked={chosen.has(label)} onChange={() => toggle(label)} />
        ))}
      </div>
    </FilterForm>
  );
}

/** A box to tick on a line 32 px tall. */
export function Check({ label, checked, disabled, onChange }: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange(): void;
}) {
  return (
    <label className="flex min-h-8 items-center gap-2 rounded-sm px-2 text-sm text-ink transition-colors duration-150 hover:bg-line-soft">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={onChange} className="h-4 w-4 accent-accent-strong" />
      {label}
    </label>
  );
}
