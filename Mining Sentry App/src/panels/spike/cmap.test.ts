import { spikeColor } from "./cmap";

test("spikeColor runs from the panel colour to dark red", () => {
  const panel = "#F5F8FB";
  expect(spikeColor(0, panel)).toBe("#F5F8FB");
  expect(spikeColor(1, panel)).toBe("#9E1B32");
  expect(spikeColor(0.45, panel)).toBe("#F7A23B");
  expect(spikeColor(-1, panel)).toBe("#F5F8FB");
  expect(spikeColor(2, panel)).toBe("#9E1B32");
  expect(spikeColor(Number.POSITIVE_INFINITY, panel)).toBe("#9E1B32");
  expect(spikeColor(Number.NaN, panel)).toBe("#F5F8FB");
});

test("spikeColor starts from the panel colour of the theme in force", () => {
  const root = document.documentElement;
  const before = root.dataset.theme;
  try {
    root.dataset.theme = "dark";
    expect(spikeColor(0)).toBe("#171D26");
    expect(spikeColor(Number.NaN)).toBe("#171D26");
    expect(spikeColor(0.15)).toBe("#FFE9A8");
    expect(spikeColor(1)).toBe("#9E1B32");
    root.dataset.theme = "light";
    expect(spikeColor(0)).toBe("#FFFFFF");
    expect(spikeColor(1)).toBe("#9E1B32");
    expect(spikeColor(0, "#0f141b")).toBe("#0F141B");
  } finally {
    if (before === undefined) delete root.dataset.theme;
    else root.dataset.theme = before;
  }
});
