// Lists taller than a browser lays out. Chromium ends an element at about 33 million pixels,
// a million rows of 34 px, and a month of seconds is 2.6 million rows. Such a list is laid out
// shorter: the row drawn at a place of the shortened list is the place plus a base. Small steps
// of the scroll keep the base, so rows pass one by one; a jump (the scroll bar dragged) takes
// the base of the place it lands on; and once the scroll rests, the place is moved, with the
// same rows in view, to where a jump to those rows would have landed.

import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, type RefObject } from "react";

/** Height of a row (px). */
export const ROW_PX = 34;
/** The most rows a list is laid out with. */
export const SHOWN_ROWS = 400_000;
/** At each end this many rows stand one for one, so both ends are reached exactly. */
export const EDGE_ROWS = 50_000;
/** A scroll step longer than this (px) is a jump. */
const JUMP_PX = 10_000;
/** The scroll rests after this long without a step (ms). */
const REST_MS = 150;

/** The rows `count` rows are laid out as. */
export function shownRows(count: number): number {
  return Math.min(count, SHOWN_ROWS);
}

/** The base of a jump to `place`. */
export function baseAt(place: number, count: number): number {
  const gap = count - shownRows(count);
  if (gap === 0 || place <= EDGE_ROWS) return 0;
  if (place >= SHOWN_ROWS - EDGE_ROWS) return gap;
  return Math.round(((place - EDGE_ROWS) / (SHOWN_ROWS - 2 * EDGE_ROWS)) * gap);
}

/** The place from which a jump shows `row`. */
export function settled(row: number, count: number): number {
  const gap = count - shownRows(count);
  if (gap === 0 || row <= EDGE_ROWS) return row;
  if (row >= count - EDGE_ROWS) return row - gap;
  return EDGE_ROWS + Math.floor(((row - EDGE_ROWS) * (SHOWN_ROWS - 2 * EDGE_ROWS)) / (count - 2 * EDGE_ROWS));
}

/**
 * The base of the list of `count` rows (null while it is not known) in the scrolling element.
 * Another list starts at its first row.
 */
export function useBase(scroller: RefObject<HTMLElement | null>, count: number | null): number {
  const base = useRef(0);
  const last = useRef(0);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const total = count ?? 0;

  const settle = useCallback(() => {
    const el = scroller.current;
    if (el === null) return;
    const place = Math.floor(el.scrollTop / ROW_PX);
    const row = place + base.current;
    const to = settled(row, total);
    if (to === place) return;
    base.current = row - to;
    el.scrollTop += (to - place) * ROW_PX;
    last.current = el.scrollTop;
    redraw();
  }, [scroller, total]);

  useLayoutEffect(() => {
    if (count !== null) return;
    base.current = 0;
    last.current = 0;
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [scroller, count]);

  useEffect(() => {
    const el = scroller.current;
    if (el === null || total <= SHOWN_ROWS) return;
    let rest: ReturnType<typeof setTimeout> | undefined;
    function onScroll() {
      const top = el!.scrollTop;
      const step = Math.abs(top - last.current);
      last.current = top;
      clearTimeout(rest);
      if (step > JUMP_PX) {
        const next = baseAt(Math.floor(top / ROW_PX), total);
        if (next !== base.current) {
          base.current = next;
          redraw();
        }
      } else if (top <= 0 || top + el!.clientHeight >= el!.scrollHeight - 1) {
        // At an end of the shortened list there may be more rows of the whole one.
        settle();
      }
      rest = setTimeout(settle, REST_MS);
    }
    // On the way down: the base is right before the rows in view are worked out.
    el.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      clearTimeout(rest);
      el.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [scroller, total, settle]);

  return total > SHOWN_ROWS ? base.current : 0;
}
