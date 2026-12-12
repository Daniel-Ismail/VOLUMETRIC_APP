import { useEffect, useState } from "react";

export interface NumberFieldProps {
  label?: string;
  /** The value shown; null shows an empty field. */
  value: number | null;
  /** How the value is written in the field. */
  format?(value: number): string;
  /**
   * Called with the typed value on Enter or when the field loses focus. Return false to
   * refuse it: the field shows the old value again.
   */
  onCommit(value: number | null): boolean | void;
  /** An empty field commits null; otherwise it is refused. */
  allowEmpty?: boolean;
  min?: number;
  max?: number;
  unit?: string;
  disabled?: boolean;
  className?: string;
}

/** Reads a typed number; a comma is a decimal separator too. */
export function parseNumber(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (t === "") return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : Number.NaN;
}

/**
 * A text box for one number, committed on Enter or on leaving it; a value that does not
 * parse or lies outside min..max is refused and the old value comes back.
 */
export function NumberField({
  label, value, format = String, onCommit, allowEmpty = false, min, max, unit, disabled,
  className = "",
}: NumberFieldProps) {
  const shown = value === null ? "" : format(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);

  function commit() {
    if (text === shown) return;
    const v = parseNumber(text);
    const ok =
      v === null
        ? allowEmpty
        : !Number.isNaN(v) && (min === undefined || v >= min) && (max === undefined || v <= max);
    if (!ok || onCommit(v) === false) setText(shown);
  }

  return (
    <label className={`inline-flex flex-col gap-1 ${className}`}>
      {label && <span className="whitespace-pre text-xs font-semibold tracking-wide text-muted">{label}</span>}
      <span className="inline-flex items-center gap-1">
        <input
          type="text"
          inputMode="decimal"
          value={text}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") setText(shown);
          }}
          className="num min-h-8 w-full min-w-0 rounded-sm border border-line bg-panel px-2 text-sm text-ink outline-none transition-colors duration-150 hover:bg-hover focus:border-accent disabled:opacity-50"
        />
        {unit && <span className="text-xs text-muted">{unit}</span>}
      </span>
    </label>
  );
}
