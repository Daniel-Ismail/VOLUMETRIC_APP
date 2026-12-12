export interface SliderProps {
  label?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  /** Greys the label and the fill while the slider stays usable (a setting that is off). */
  muted?: boolean;
  onChange(value: number): void;
  /** Called with the value when the slider is let go: pointer up, or a key released. */
  onRelease?(value: number): void;
  className?: string;
}

/** A range slider with an accent fill; its label is the caller's text (no value text). */
export function Slider({
  label, value, min, max, step = 1, disabled, muted, onChange, onRelease, className = "",
}: SliderProps) {
  const grey = disabled || muted;
  return (
    <label className={`inline-flex flex-col gap-1 ${className}`}>
      {label && (
        <span className={`whitespace-pre text-xs font-semibold tracking-wide ${grey ? "text-muted/60" : "text-muted"}`}>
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
        onPointerUp={(e) => onRelease?.(Number(e.currentTarget.value))}
        onKeyUp={(e) => onRelease?.(Number(e.currentTarget.value))}
        className={`h-8 w-full disabled:opacity-50 ${muted ? "accent-muted" : "accent-accent"}`}
      />
    </label>
  );
}
