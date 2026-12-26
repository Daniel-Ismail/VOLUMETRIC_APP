export interface SelectOption<T extends string> {
  value: T;
  label: string;
}

export interface SelectProps<T extends string> {
  label?: string;
  /** The list's accessible name when it has no visible label. */
  "aria-label"?: string;
  value: T;
  options: readonly SelectOption<T>[];
  onChange(value: T): void;
  disabled?: boolean;
  className?: string;
}

/** A drop-down list of fixed choices. */
export function Select<T extends string>({
  label, "aria-label": ariaLabel, value, options, onChange, disabled, className = "",
}: SelectProps<T>) {
  return (
    <label className={`inline-flex flex-col gap-1 ${className}`}>
      {label && <span className="text-xs font-semibold tracking-wide text-muted">{label}</span>}
      <select
        aria-label={ariaLabel}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as T)}
        className="min-h-8 rounded-sm border border-line bg-panel px-2 text-sm text-ink outline-none transition-colors duration-150 hover:bg-hover focus:border-accent disabled:opacity-50"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
