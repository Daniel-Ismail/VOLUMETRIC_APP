import { tintOf } from "./tints";

test("tintOf centres on the median", () => {
  const tints = tintOf([800, 800, 790, 810]);
  const expected = [0, 0, -2 / 3, 2 / 3];
  expect(tints).toHaveLength(4);
  tints.forEach((t, i) => expect(Math.abs(t - expected[i])).toBeLessThan(1e-9));
});
