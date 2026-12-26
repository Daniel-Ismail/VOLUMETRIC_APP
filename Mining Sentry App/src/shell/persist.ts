// The page in view, the maximised cards and the switches of the 3D view, kept between runs.

import { isPageId, type PageId } from "./pages";

/** Where the page state is kept. */
export const PAGE_KEY = "page.v3";
/** Where the version before kept it, without the switches of the 3D view. */
const PAGE_KEY_BEFORE = "page.v2";
/** Where the first version kept its panel layout. */
const OLD_LAYOUT_KEY = "layout.v1";

export interface PageState {
  page: PageId;
  /** The maximised card of each page that has one. */
  maximised: Partial<Record<PageId, string>>;
  /** Whether the 3D view shows what the sensors cover, and the mesh. */
  coverage: boolean;
  mesh: boolean;
}

/**
 * The state kept: the Live page with no card maximised, and coverage and mesh shown, where the
 * value is missing or malformed.
 */
export function loadPageState(): PageState {
  const state: PageState = { page: "live", maximised: {}, coverage: true, mesh: true };
  try {
    const now = localStorage.getItem(PAGE_KEY);
    const saved: unknown = JSON.parse(now ?? localStorage.getItem(PAGE_KEY_BEFORE) ?? "null");
    if (typeof saved !== "object" || saved === null) return state;
    const { page, maximised, coverage, mesh } = saved as Partial<Record<keyof PageState, unknown>>;
    if (typeof page === "string" && isPageId(page)) state.page = page;
    if (typeof maximised === "object" && maximised !== null) {
      for (const [id, card] of Object.entries(maximised)) {
        if (isPageId(id) && typeof card === "string" && card !== "") state.maximised[id] = card;
      }
    }
    if (now === null) return state;
    if (typeof coverage === "boolean") state.coverage = coverage;
    if (typeof mesh === "boolean") state.mesh = mesh;
  } catch {
    // Not JSON, or the storage is blocked: the defaults stand.
  }
  return state;
}

export function savePageState({ page, maximised, coverage, mesh }: PageState): void {
  try {
    localStorage.setItem(PAGE_KEY, JSON.stringify({ page, maximised, coverage, mesh }));
  } catch {
    // A full or blocked storage only costs the state at the next start.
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
