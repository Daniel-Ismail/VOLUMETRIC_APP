import { useEffect, useRef, useState, type FocusEvent } from "react";

export interface NumberFieldProps {
  label?: string;
  /** The field's accessible name when it has no visible label. */
  "aria-label"?: string;
  /** The value shown; null shows an empty field. */
  value: number | null;
  /** How the value is written in the field. */
  format?(value: number): string;
  /**
   * Called with the typed value on Enter or when the field loses focus. Return false to
   * refuse it: the field shows the old value again. A promise holds the typed text until it
   * settles; then the field shows `value` as it stands, taken or not.
   */
  onCommit(value: number | null): boolean | void | Promise<unknown>;
  /**
   * Called when the typed text is refused: it does not parse, is empty without `allowEmpty`,
   * lies outside min..max, or `onCommit` returned false.
   */
  onRefuse?(): void;
  /** Called with the text as it is typed, before it is committed. */
  onText?(text: string): void;
  /**
   * Whether leaving the field commits the typed text (the default), or a test of where focus
   * goes; when it says no, the text waits for Enter or for the panel to take it.
   */
  commitOnBlur?: boolean | ((e: FocusEvent<HTMLInputElement>) => boolean);
  /** An empty field commits null; otherwise it is refused. */
  allowEmpty?: boolean;
  min?: number;
  max?: number;
  unit?: string;
  disabled?: boolean;
  className?: string;
}

/** The look of a typed field (give it a width). */
export const FIELD_CLASS =
  "num min-h-8 min-w-0 rounded-sm border border-line bg-panel px-2 text-sm text-ink outline-none transition-colors duration-150 hover:bg-hover focus:border-accent disabled:opacity-50";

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
  label, "aria-label": ariaLabel, value, format = String, onCommit, onRefuse, onText, commitOnBlur = true, allowEmpty = false,
  min, max, unit, disabled, className = "",
}: NumberFieldProps) {
  const shown = value === null ? "" : format(value);
  const [text, setText] = useState(shown);
  // The text of the value in force, for a commit that settles after a re-render.
  const latest = useRef(shown);
  useEffect(() => {
    latest.current = shown;
    setText(shown);
  }, [shown]);

  /** After every commit the field shows the value in force, as the viewer's boxes do. */
  function commit() {
    if (text === shown) return;
    const v = parseNumber(text);
    const ok =
      v === null
        ? allowEmpty
        : !Number.isNaN(v) && (min === undefined || v >= min) && (max === undefined || v <= max);
    const result = ok ? onCommit(v) : false;
    if (result === false) onRefuse?.();
    const resync = () => setText(latest.current);
    if (result instanceof Promise) void result.then(resync, resync);
    else resync();
  }

  return (
    <label className={`inline-flex flex-col gap-1 ${className}`}>
      {label && <span className="whitespace-pre text-xs font-semibold tracking-wide text-muted">{label}</span>}
      <span className="inline-flex items-center gap-1">
        <input
          type="text"
          inputMode="decimal"
          aria-label={ariaLabel}
          value={text}
          disabled={disabled}
          onChange={(e) => {
            setText(e.target.value);
            onText?.(e.target.value);
          }}
          onBlur={(e) => {
            if (typeof commitOnBlur === "function" ? commitOnBlur(e) : commitOnBlur) commit();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") {
              setText(shown);
              onText?.(shown);
            }
          }}
          className={`${FIELD_CLASS} w-full`}
        />
        {unit && <span className="text-xs text-muted">{unit}</span>}
      </span>
    </label>
  );
}
