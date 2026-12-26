import { useEffect, useRef, useState, type FocusEvent } from "react";

export interface NumberFieldProps {
  label?: string;
  /** The field's accessible name when it has no visible label. */
  "aria-label"?: string;
  /** What the field is for, shown while the pointer rests on it. */
  title?: string;
  /** The value shown; null shows an empty field. */
  value: number | null;
  /** How the value is written in the field. */
  format?(value: number): string;
  /**
   * Called with the typed value on Enter or when the field loses focus. Return false to
   * refuse it: the field shows the old value again. A promise holds the typed text until it
   * settles; then the field shows `value` as it stands, taken or not, unless something else is
   * being typed by then. `waiting` says that an earlier change has not been answered, so that `value`
   * may be about to change: equal to it is then no reason to leave a typed value out.
   */
  onCommit(value: number | null, waiting: boolean): boolean | void | Promise<unknown>;
  /**
   * Called when the typed text is refused: it does not parse, is empty without `allowEmpty`,
   * lies outside min..max, or `onCommit` returned false.
   */
  onRefuse?(): void;
  /** Called with the text as it is typed, before it is committed; with null when Escape drops it. */
  onText?(text: string | null): void;
  /**
   * Whether leaving the field commits the typed text (the default), or a test of where focus
   * goes; when it says no, the text waits for Enter or for the panel to take it.
   */
  commitOnBlur?: boolean | ((e: FocusEvent<HTMLInputElement>) => boolean);
  /** An empty field commits null; otherwise it is refused. */
  allowEmpty?: boolean;
  /** A change of `value` that the field did not send itself is on its way: see `onCommit`. */
  waiting?: boolean;
  /** Another one shows `value` in place of what is typed. */
  revision?: string | number;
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
  label, "aria-label": ariaLabel, title, value, format = String, onCommit, onRefuse, onText, commitOnBlur = true, allowEmpty = false,
  waiting = false, revision, min, max, unit, disabled, className = "",
}: NumberFieldProps) {
  const shown = value === null ? "" : format(value);
  const [text, setText] = useState(shown);
  // The text of the value in force, for a commit that settles after a re-render.
  const latest = useRef(shown);
  /** The text committed last, while its promise has not settled. */
  const sent = useRef<string | null>(null);
  const last = useRef<Promise<unknown> | null>(null);
  /** Something is typed that has not been committed: a new value does not take its place. */
  const typing = useRef(false);

  /** Shows the value in force, or the one on its way to be it, as the viewer's boxes do after a commit. */
  function resync() {
    if (!typing.current) setText(sent.current ?? latest.current);
  }
  useEffect(() => {
    latest.current = shown;
    resync();
  }, [shown]);
  useEffect(() => {
    typing.current = false;
    sent.current = null;
    resync();
  }, [revision]);

  function commit() {
    const typed = typing.current;
    typing.current = false;
    if (text === (sent.current ?? shown) && !(waiting && typed)) return;
    const v = parseNumber(text);
    const ok =
      v === null
        ? allowEmpty
        : !Number.isNaN(v) && (min === undefined || v >= min) && (max === undefined || v <= max);
    const result = ok ? onCommit(v, waiting || sent.current !== null) : false;
    if (result === false) onRefuse?.();
    if (!(result instanceof Promise)) {
      resync();
      return;
    }
    sent.current = text;
    const settled = () => {
      // A later commit is on its way: its answer is the one to show.
      if (last.current !== result) return;
      sent.current = null;
      resync();
    };
    last.current = result;
    void result.then(settled, settled);
  }

  return (
    <label title={title} className={`inline-flex flex-col gap-1 ${className}`}>
      {label && <span className="whitespace-pre text-xs font-semibold tracking-wide text-muted">{label}</span>}
      <span className="inline-flex items-center gap-1">
        <input
          type="text"
          inputMode="decimal"
          aria-label={ariaLabel}
          value={text}
          disabled={disabled}
          onChange={(e) => {
            typing.current = true;
            setText(e.target.value);
            onText?.(e.target.value);
          }}
          onBlur={(e) => {
            if (typeof commitOnBlur === "function" ? commitOnBlur(e) : commitOnBlur) commit();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") {
              typing.current = false;
              resync();
              onText?.(null);
            }
          }}
          className={`${FIELD_CLASS} w-full`}
        />
        {unit && <span className="text-xs text-muted">{unit}</span>}
      </span>
    </label>
  );
}
