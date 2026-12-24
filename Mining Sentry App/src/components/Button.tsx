import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant = "normal" | "primary" | "warn" | "bad" | "quiet";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** normal: panel face; primary: accent face; warn: warning face; bad: alarm face; quiet: no face. */
  variant?: ButtonVariant;
}

const FACES: Record<ButtonVariant, string> = {
  normal: "bg-panel text-ink hover:bg-hover border border-line",
  primary: "bg-accent-strong text-accent-strong-ink hover:bg-accent-strong/90",
  warn: "bg-warn-face text-warn border border-warn/60 hover:border-warn",
  bad: "bg-bad-face text-bad border border-bad/60 hover:border-bad",
  quiet: "bg-transparent text-ink hover:bg-hover",
};

/** A button at least 32 px tall with the viewer's bold capital label. */
export function Button({ variant = "normal", className = "", type = "button", ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex min-h-8 items-center justify-center gap-2 whitespace-pre rounded-sm px-3 text-xs font-semibold tracking-wide transition-colors duration-150 ease-[cubic-bezier(.2,.8,.2,1)] disabled:opacity-50 ${FACES[variant]} ${className}`}
      {...rest}
    />
  );
}
