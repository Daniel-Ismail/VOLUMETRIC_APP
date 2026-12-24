// Lines of a terminal in the mono font on the console colours, kept at their end while nobody scrolls back.

import { useLayoutEffect, useRef } from "react";

/** This near to its end the box stands at it: a scrolled height may be a fraction of a pixel off. */
const END_PX = 4;

export interface ConsoleLinesProps {
  /** Its accessible name. */
  label: string;
  lines: readonly string[];
  /** New lines scroll it to its end when it stands there (the default). */
  follow?: boolean;
  /** Its lines come too fast to be read out one by one. */
  quiet?: boolean;
  /** Gives its height and the size of its text. */
  className?: string;
}

export function ConsoleLines({ label, lines, follow = true, quiet, className = "" }: ConsoleLinesProps) {
  const box = useRef<HTMLPreElement>(null);
  /** It stands at its end. */
  const atEnd = useRef(true);
  const text = lines.join("\n");
  useLayoutEffect(() => {
    if (follow) atEnd.current = true;
  }, [follow]);
  useLayoutEffect(() => {
    if (follow && atEnd.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [text, follow]);
  return (
    <pre
      ref={box}
      role="log"
      aria-label={label}
      aria-live={quiet ? "off" : undefined}
      tabIndex={0}
      onScroll={({ currentTarget: { scrollTop, clientHeight, scrollHeight } }) => {
        atEnd.current = scrollHeight - scrollTop - clientHeight < END_PX;
      }}
      className={`num m-0 overflow-y-auto rounded-md bg-console p-2 break-words whitespace-pre-wrap text-console-ink ${className}`}
    >
      {text}
    </pre>
  );
}
