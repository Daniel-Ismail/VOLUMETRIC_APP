import { render } from "@testing-library/react";
import { Heatmap } from "./Heatmap";

afterEach(() => {
  vi.restoreAllMocks();
});

test.each([
  ["light", "#FFFFFF"],
  ["dark", "#171D26"],
])("a heat map draws row 0 at the bottom, empty zones in the %s panel colour", (theme, panel) => {
  const root = document.documentElement;
  const before = root.dataset.theme;
  root.dataset.theme = theme;
  onTestFinished(() => {
    if (before === undefined) delete root.dataset.theme;
    else root.dataset.theme = before;
  });
  const cells: [x: number, y: number, colour: string][] = [];
  const ctx = {
    fillStyle: "",
    fillRect(x: number, y: number) {
      cells.push([x, y, this.fillStyle]);
    },
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as never);
  // 2×2 zones: only row 0, column 1 has hits.
  render(<Heatmap map={{ sensor: 1, res: 2, hits: [0, 4, 0, 0], max_text: "max 4 in one zone", text: "" }} vmax={4} />);

  expect(cells).toHaveLength(4);
  expect(cells.filter(([, , c]) => c === "#9E1B32")).toEqual([[1, 1, "#9E1B32"]]);
  expect(cells.filter(([, , c]) => c === panel).map(([x, y]) => [x, y])).toEqual([[0, 1], [0, 0], [1, 0]]);
});
