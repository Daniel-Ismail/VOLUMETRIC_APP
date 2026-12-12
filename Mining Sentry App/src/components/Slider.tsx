import { useEffect, useRef } from "react";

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
  /**
   * Called with the value when a move is committed: the slider let go (wherever the pointer
   * is then) or a key step. Comes from the input's native change event.
   */
  onRelease?(value: number): void;
  className?: string;
}

/** A range slider with an accent fill; its label is the caller's text (no value text). */
export function Slider({
  label, value, min, max, step = 1, disabled, muted, onChange, onRelease, className = "",
}: SliderProps) {
  const grey = disabled || muted;
  const input = useRef<HTMLInputElement>(null);
  const release = useRef(onRelease);
  release.current = onRelease;
  // React's onChange follows every move; the native change event fires only on a commit.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const commit = () => release.current?.(Number(el.value));
    el.addEventListener("change", commit);
    return () => el.removeEventListener("change", commit);
  }, []);
  return (
    <label className={`inline-flex flex-col gap-1 ${className}`}>
      {label && (
        <span className={`whitespace-pre text-xs font-semibold tracking-wide ${grey ? "text-muted/60" : "text-muted"}`}>
          {label}
        </span>
      )}
      <input
        ref={input}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className={`h-8 w-full disabled:opacity-50 ${muted ? "accent-muted" : "accent-accent"}`}
      />
    </label>
  );
}
