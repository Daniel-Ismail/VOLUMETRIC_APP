import { cellText } from "./cellText";

test("a cell's text is set as wide as its cell allows", () => {
  // Cells of 26 px, three sensors side by side: "797", "80.0", "31.37".
  expect([3, 4, 5].map((n) => cellText(n, 26))).toEqual(["mono", "sans", "tight"]);
  // One sensor on its own.
  expect(cellText(5, 64)).toBe("mono");
});
