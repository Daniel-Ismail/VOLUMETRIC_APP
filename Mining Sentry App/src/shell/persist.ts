// The page in view and the maximised cards, kept between runs.

import { isPageId, type PageId } from "./pages";

/** Where the page state is kept. */
export const PAGE_KEY = "page.v2";
/** Where the first version kept its panel layout. */
const OLD_LAYOUT_KEY = "layout.v1";

export interface PageState {
  page: PageId;
  /** The maximised card of each page that has one. */
  maximised: Partial<Record<PageId, string>>;
}

/** The state kept: the Live page with no card maximised where the value is missing or malformed. */
export function loadPageState(): PageState {
  const state: PageState = { page: "live", maximised: {} };
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PAGE_KEY) ?? "null");
    if (typeof saved !== "object" || saved === null) return state;
    const { page, maximised } = saved as { page?: unknown; maximised?: unknown };
    if (typeof page === "string" && isPageId(page)) state.page = page;
    if (typeof maximised === "object" && maximised !== null) {
      for (const [id, card] of Object.entries(maximised)) {
        if (isPageId(id) && typeof card === "string" && card !== "") state.maximised[id] = card;
      }
    }
  } catch {
    // Not JSON, or the storage is blocked: the defaults stand.
  }
  return state;
}

export function savePageState({ page, maximised }: PageState): void {
  try {
    localStorage.setItem(PAGE_KEY, JSON.stringify({ page, maximised }));
  } catch {
    // A full or blocked storage only costs the page at the next start.
  }
}

/** Removes the panel layout the first version kept. */
export function forgetOldLayout(): void {
  try {
    localStorage.removeItem(OLD_LAYOUT_KEY);
  } catch {
    // Blocked storage holds nothing to forget.
  }
}
