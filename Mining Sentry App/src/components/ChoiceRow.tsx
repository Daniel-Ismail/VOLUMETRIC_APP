import { useId } from "react";
import { Button } from "./Button";

/** A labelled row of buttons, one per choice, the chosen one lit. */
export function ChoiceRow<T extends string>({ label, value, options, disabled, onChange }: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  disabled: boolean;
  onChange(value: T): void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <span id={id} className="text-xs font-semibold tracking-wide text-muted">{label}</span>
      <div role="group" aria-labelledby={id} className="flex flex-wrap gap-1">
        {options.map((o) => (
          <Button
            key={o.value}
            aria-pressed={o.value === value}
            variant={o.value === value ? "primary" : "normal"}
            disabled={disabled}
            onClick={() => o.value !== value && onChange(o.value)}
          >
            {o.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
