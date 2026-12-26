// Which window this is: the main one, or that of a single page. The app opens the second kind
// at "index.html?window=<page>".

/** The pages that open in a window of their own. */
export type WindowPage = "history" | "alerts";

/** The page the address names in its search part; null in the main window. */
export function pageWindowOf(search: string): WindowPage | null {
  const page = new URLSearchParams(search).get("window");
  return page === "history" || page === "alerts" ? page : null;
}
