// Lines of a terminal in the mono font on the console colours, kept at their end.

import { useLayoutEffect, useRef } from "react";

export interface ConsoleLinesProps {
  /** Its accessible name. */
  label: string;
  lines: readonly string[];
  /** New lines scroll it to its end (the default). */
  follow?: boolean;
  /** Its lines come too fast to be read out one by one. */
  quiet?: boolean;
  /** Gives its height and the size of its text. */
  className?: string;
}

export function ConsoleLines({ label, lines, follow = true, quiet, className = "" }: ConsoleLinesProps) {
  const box = useRef<HTMLPreElement>(null);
  const text = lines.join("\n");
  useLayoutEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [text, follow]);
  return (
    <pre
      ref={box}
      role="log"
      aria-label={label}
      aria-live={quiet ? "off" : undefined}
      tabIndex={0}
      className={`num m-0 overflow-y-auto rounded-md bg-console p-2 break-words whitespace-pre-wrap text-console-ink ${className}`}
    >
      {text}
    </pre>
  );
}
