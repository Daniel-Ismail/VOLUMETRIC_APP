export interface ToggleProps {
  /** The name before ON / OFF, e.g. "COVERAGE". */
  label: string;
  on: boolean;
  onChange(on: boolean): void;
  disabled?: boolean;
  className?: string;
}

/** The viewer's toggle: "<LABEL>  ON" on a green face, "<LABEL>  OFF" on the panel face. */
export function Toggle({ label, on, onChange, disabled, className = "" }: ToggleProps) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`inline-flex min-h-8 items-center justify-center whitespace-pre rounded-sm border px-3 text-xs font-semibold tracking-wide transition-colors duration-150 ease-[cubic-bezier(.2,.8,.2,1)] disabled:opacity-50 ${
        on ? "border-ok/40 bg-ok-face text-ok" : "border-line bg-panel text-ink hover:bg-hover"
      } ${className}`}
    >
      {`${label}  ${on ? "ON" : "OFF"}`}
    </button>
  );
}
