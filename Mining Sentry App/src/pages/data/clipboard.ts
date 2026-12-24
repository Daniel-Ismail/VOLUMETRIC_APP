// The rows as tab-separated text, and the way of a text to the clipboard.

import type { DataColumn } from "../../backend/types";
import type { TimeBase, Unit } from "../../lib/units";
import { columnTitle, formatCell, type Row } from "./cells";

/** The rows as the grid shows them under a line of titles; `rows` hold the values of `columns` in their order. */
export function tsvOf(columns: readonly DataColumn[], rows: readonly Row[], unit: Unit, tb: TimeBase): string {
  // A tab or a line break within a text would open a cell or a row.
  const line = (texts: string[]) => texts.map((t) => t.replace(/[\t\r\n]+/g, " ")).join("\t");
  return [
    line(columns.map((c) => columnTitle(c, unit, tb))),
    ...rows.map((row) => line(columns.map((c, i) => formatCell(row[i], c, unit, tb)))),
  ].join("\n");
}

/** Puts `text` on the clipboard; false when neither way worked. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyFromBox(text);
  }
}

/** The older way: a hidden text box, its text selected and copied. */
function copyFromBox(text: string): boolean {
  const before = document.activeElement;
  const box = document.createElement("textarea");
  box.value = text;
  box.style.position = "fixed";
  box.style.opacity = "0";
  document.body.append(box);
  box.focus();
  box.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    box.remove();
    if (before instanceof HTMLElement) before.focus();
  }
}
