export interface SliderProps {
  label?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange(value: number): void;
  className?: string;
}

/** A range slider with an accent fill; its label is the caller's text (no value text). */
export function Slider({ label, value, min, max, step = 1, disabled, onChange, className = "" }: SliderProps) {
  return (
    <label className={`inline-flex flex-col gap-1 ${className}`}>
      {label && (
        <span className={`whitespace-pre text-xs font-semibold tracking-wide ${disabled ? "text-muted/60" : "text-muted"}`}>
          {label}
        </span>
      )}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-8 w-full accent-accent disabled:opacity-50"
      />
    </label>
  );
}
