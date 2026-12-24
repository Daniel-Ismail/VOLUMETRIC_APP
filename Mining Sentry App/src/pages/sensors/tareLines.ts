// The lines of the tare terminal.

import type { Snapshot } from "../../backend/types";

/** The terminal shows this many lines, plus the progress bar during a test. */
const LOG_LINES = 10;
/** What the engine shows while the tare log is empty. */
const HELP = [
  "Belt EMPTY -> set the time -> START TARE.",
  "Every zone's distance is averaged and saved;",
  "height = tare - distance from then on.",
];

/** A line for the terminal that the published log does not carry yet. */
export interface Pending {
  /** The line as shown, stamped with the time. */
  line: string;
  /** The text the engine logs for it. */
  text: string;
  /** The last published line when it came: once the log moves on, the log has it. */
  after: string | undefined;
}

/** The published log without the progress bar a running test adds at its end. */
function logLines(snap: Snapshot): string[] {
  const lines = [...snap.tare.log];
  if (snap.tare.test) lines.pop();
  return lines;
}

/**
 * The terminal: the published log, a pending line the log does not carry yet (in place of the
 * help), the last ten of those, then the progress bar while a test runs.
 */
export function terminalLines(snap: Snapshot, pending: Pending | null): string[] {
  let lines = logLines(snap);
  const last = lines.at(-1);
  if (pending && last === pending.after && !last?.endsWith(`  ${pending.text}`)) {
    if (lines.length === HELP.length && lines.every((l, i) => l === HELP[i])) lines = [];
    lines.push(pending.line);
  }
  lines.splice(0, Math.max(0, lines.length - LOG_LINES));
  if (snap.tare.test) lines.push(snap.tare.log[snap.tare.log.length - 1]);
  return lines;
}

/** `text` as a line for the terminal of `snap`, stamped with the local time as the engine does. */
export function pendingLine(snap: Snapshot, text: string): Pending {
  const d = new Date();
  const stamp = [d.getHours(), d.getMinutes(), d.getSeconds()].map((x) => String(x).padStart(2, "0")).join(":");
  return { line: `${stamp}  ${text}`, text, after: logLines(snap).at(-1) };
}
