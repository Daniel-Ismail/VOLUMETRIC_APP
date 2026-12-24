import { EDGE_ROWS, SHOWN_ROWS, baseAt, settled, shownRows } from "./tall";

const MONTH = 2_592_000;

test("a list the browser can lay out stands as it is", () => {
  expect(shownRows(86_400)).toBe(86_400);
  expect(baseAt(5000, 86_400)).toBe(0);
  expect(settled(5000, 86_400)).toBe(5000);
});

test("a taller list keeps its ends row for row and spreads the rest", () => {
  expect(shownRows(MONTH)).toBe(SHOWN_ROWS);
  const gap = MONTH - SHOWN_ROWS;
  expect(baseAt(0, MONTH)).toBe(0);
  expect(baseAt(EDGE_ROWS, MONTH)).toBe(0);
  expect(baseAt(SHOWN_ROWS - EDGE_ROWS, MONTH)).toBe(gap);
  expect(baseAt(SHOWN_ROWS - 1, MONTH) + SHOWN_ROWS - 1).toBe(MONTH - 1);
  let last = 0;
  for (let at = 0; at < SHOWN_ROWS; at += 997) {
    expect(baseAt(at, MONTH)).toBeGreaterThanOrEqual(last);
    last = baseAt(at, MONTH);
  }
});

test("the place of a row leads back to it", () => {
  for (const row of [0, 10, EDGE_ROWS, 1_000_000, 2_000_000, MONTH - EDGE_ROWS, MONTH - 1]) {
    const at = settled(row, MONTH);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(at).toBeLessThan(SHOWN_ROWS);
    expect(Math.abs(at + baseAt(at, MONTH) - row)).toBeLessThanOrEqual(10);
  }
});
