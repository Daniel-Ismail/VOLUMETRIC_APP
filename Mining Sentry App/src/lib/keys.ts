// The window's keys: Space pause, R reset view, M spike monitor, D dashboard, E export,
// ? the shortcuts sheet, Escape closes a sheet (and is left alone when none is open).
// Keys typed into a field are the field's.

export interface KeyHandlers {
  /** Space: pause or resume. */
  pause(): void;
  /** R: reset the 3D camera. */
  resetView(): void;
  /** M: the spike monitor. */
  spikeMonitor(): void;
  /** D: the belt dashboard. */
  dashboard(): void;
  /** E: the export panel. */
  exportPanel(): void;
  /** ?: the shortcuts sheet. */
  shortcuts(): void;
  /** Escape: close the sheet that is open; true when one was. */
  close(): boolean;
}

/** The key reference shown in the shortcuts sheet, in this order. */
export const KEY_TABLE: readonly (readonly [key: string, action: string])[] = [
  ["Space", "Pause / resume"],
  ["R", "Reset the 3D view"],
  ["M", "Spike monitor"],
  ["D", "Belt dashboard"],
  ["E", "Export"],
  ["?", "This sheet"],
  ["Esc", "Close the sheet"],
];

/** The event comes from a place where keys are typed. */
function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/** Listens for the window's keys on the document; returns the function that stops it. */
export function bindKeys(h: KeyHandlers): () => void {
  const actions: Record<string, () => void> = {
    " ": h.pause,
    r: h.resetView,
    m: h.spikeMonitor,
    d: h.dashboard,
    e: h.exportPanel,
    "?": h.shortcuts,
  };

  function onKey(e: KeyboardEvent) {
    if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
    if (typing(e.target)) return;
    // Escape belongs to the shell only while it has something to close.
    if (e.key === "Escape") {
      if (h.close() === true) e.preventDefault();
      return;
    }
    const action = actions[e.key.toLowerCase()];
    if (!action) return;
    e.preventDefault();
    action();
  }

  document.addEventListener("keydown", onKey);
  return () => document.removeEventListener("keydown", onKey);
}
