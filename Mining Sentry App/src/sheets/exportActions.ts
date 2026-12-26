// The three exports of the Export sheet. The sheet tells how the last one went; one that ends after
// the sheet has closed is toasted instead.

import { backend } from "../backend";
import type { ExportData } from "../backend/types";
import { baseName } from "../lib/files";
import { ERROR_MS, TOAST_MS } from "../shell/actions";
import { useApp } from "../state/store";

export type ExportKind = "report" | "workbook" | "csv";

/** Per export: its command and how the line about its failure begins. */
const EXPORTS: Record<ExportKind, { cmd: string; failed: string }> = {
  report: { cmd: "export_report", failed: "report failed" },
  workbook: { cmd: "export_workbook", failed: "workbook failed" },
  csv: { cmd: "export_csv", failed: "export failed" },
};

/**
 * Writes the files of `period` and keeps their names, or why it failed, in the store. One export
 * runs at a time: nothing happens while another does.
 */
export async function exportFiles(kind: ExportKind, period: ExportData["period"]): Promise<void> {
  const { cmd, failed } = EXPORTS[kind];
  const sheetOpen = () => useApp.getState().sheet === "export";
  if (useApp.getState().exportRunning) return;
  useApp.setState({ exportRunning: true, exportError: null });
  try {
    const reply = await backend().invoke<string | string[] | null>(cmd, { period });
    const names = [reply].flat().filter((path) => path !== null).map(baseName).filter(Boolean);
    if (sheetOpen()) useApp.setState({ lastExport: names });
    else if (names.length > 0) useApp.getState().pushToast(names.join(", "), "ok", TOAST_MS);
  } catch (err) {
    const text = `${failed}: ${String(err)}`;
    if (sheetOpen()) useApp.setState({ exportError: text });
    else useApp.getState().pushToast(text, "bad", ERROR_MS);
  } finally {
    useApp.setState({ exportRunning: false });
  }
}
