// The question before the counted total starts again, the same wherever it is asked.

import { backend } from "../../backend";
import type { DialogSpec } from "../../state/store";

/** The app reports the reset in the status line; the dialog toasts a failure. */
export const RESET_TOTAL: DialogSpec = {
  title: "Reset the total",
  text: "The counted total starts again from zero.",
  action: "Reset total",
  tone: "bad",
  onConfirm: () => backend().invoke("reset_total"),
};
