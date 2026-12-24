// The focus of what opens over a page (sheets and dialogs): it moves in, stays inside while
// Tab is pressed, and goes back to where it was.

import { useEffect, type KeyboardEvent, type RefObject } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Moves the focus to `first` while the component is mounted, and back when it goes. */
export function useFocusInside(first: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const before = document.activeElement;
    const el = first.current;
    el?.focus();
    return () => {
      // Whatever took the focus meanwhile (a dialog over a sheet) keeps it.
      const now = document.activeElement;
      if (now !== null && now !== document.body && !el?.contains(now)) return;
      if (before instanceof HTMLElement) before.focus();
    };
  }, [first]);
}

/**
 * The keys of an open box: Tab goes round its controls, and Space presses the button that has
 * the focus instead of reaching the window's keys.
 */
export function boxKeys(e: KeyboardEvent<HTMLElement>): void {
  if (e.key === " " && e.target instanceof HTMLButtonElement) {
    e.stopPropagation();
    return;
  }
  if (e.key !== "Tab") return;
  const box = e.currentTarget;
  const stops = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)];
  if (stops.length === 0) return;
  const at = document.activeElement;
  const [first, last] = [stops[0], stops[stops.length - 1]];
  if (e.shiftKey ? at === first || at === box : at === last) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  }
}
