// The window's keys: Space pause, R reset view, the digits the pages, M alerts, D history,
// E export, A the adjust sheet, ? the shortcuts sheet, Escape closes a sheet or restores a card
// (and is left alone when there is neither). Keys typed into a field are the field's; a slider,
// a checkbox and a list keep only those they use.

import { PAGES, type PageId } from "../shell/pages";

export interface KeyHandlers {
  /** Space: pause or resume. */
  pause(): void;
  /** R: reset the 3D camera. */
  resetView(): void;
  /** 1 to 6: the page of that number. */
  page(id: PageId): void;
  /** M: the Alerts page, where the spike monitor is. */
  alerts(): void;
  /** D: the History page, where the belt dashboard is. */
  history(): void;
  /** E: the export sheet. */
  exportSheet(): void;
  /** A: the sheet with the view, filter, belt and units controls. */
  adjust(): void;
  /** ?: the shortcuts sheet. */
  shortcuts(): void;
  /** Escape: close what is open over the page or restore its card; true when something was. */
  escape(): boolean;
}

/** The key reference shown in the shortcuts sheet, in this order. */
export const KEY_TABLE: readonly (readonly [key: string, action: string])[] = [
  ["Space", "Pause / resume"],
  ["R", "Reset the 3D view"],
  ["1 … 6", "Pages"],
  ["M", "Alerts"],
  ["D", "History"],
  ["E", "Export"],
  ["A", "Adjust the view, filter, belt and units"],
  ["?", "This sheet"],
  ["Esc", "Close a sheet or restore a card"],
];

/**
 * `target` takes `key` for itself. A field for a text or a number takes every key, Escape too: it
 * may hold a text not taken yet. A slider uses none of the window's keys, a checkbox only Space,
 * and a list all but Escape, as letters pick from it.
 */
export function keepsKey(target: EventTarget | null, key: string): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLSelectElement) return key !== "Escape";
  if (target instanceof HTMLInputElement) {
    if (target.type === "range") return false;
    return target.type !== "checkbox" || key === " ";
  }
  return target.tagName === "TEXTAREA";
}

/**
 * Listens for the window's keys on the document; returns the function that stops it. While
 * `resting` is true (a question is open) every key but Escape is left alone.
 */
export function bindKeys(h: KeyHandlers, resting: () => boolean = () => false): () => void {
  const actions: Record<string, () => void> = {
    " ": h.pause,
    r: h.resetView,
    m: h.alerts,
    d: h.history,
    e: h.exportSheet,
    a: h.adjust,
    "?": h.shortcuts,
    ...Object.fromEntries(PAGES.map((p) => [p.key, () => h.page(p.id)])),
  };

  function onKey(e: KeyboardEvent) {
    if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
    if (keepsKey(e.target, e.key)) return;
    // Escape belongs to the shell only while it has something to close.
    if (e.key === "Escape") {
      if (h.escape() === true) e.preventDefault();
      return;
    }
    if (resting()) return;
    const action = actions[e.key.toLowerCase()];
    if (!action) return;
    e.preventDefault();
    action();
  }

  document.addEventListener("keydown", onKey);
  return () => document.removeEventListener("keydown", onKey);
}
