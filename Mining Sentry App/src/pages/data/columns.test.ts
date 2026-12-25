import { backend } from "../../backend";
import type { DataPage } from "../../backend/types";
import { columnTitle } from "./cells";
import { columnWidth, visibleKeys } from "./columns";

/** Room for the columns beside the sidebar of a window 1440 px wide, without a scroll bar. */
const GRID_WIDTH = 1148;

test("the usual columns of the minutes fit a window 1440 px wide", async () => {
  const { columns } = (await backend().invoke("data_query", { q: { tab: "minutes" } })) as DataPage;
  const visible = visibleKeys("minutes", columns, {});
  expect(visible).toHaveLength(8);
  const widths = columns.map((column) => {
    const title = columnTitle(column, "mm", "h");
    const width = columnWidth(column, title, "mm");
    // The title, at 7 px a character, and beside it the filter button (28 px) with the margins.
    expect(width - title.length * 7).toBeGreaterThanOrEqual(58);
    return width;
  });
  expect(widths.reduce((sum, w) => sum + w, 0)).toBeLessThanOrEqual(GRID_WIDTH);
});
