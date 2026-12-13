import { fitLinear, fitLog, fitRange, nice } from "./fit";

test("nice rounds up to 1, 2, 5 or 10 times a power of ten", () => {
  expect(nice(123)).toBe(200);
  expect(nice(5)).toBe(5);
});

test("fitRange keeps the range until the data leaves it or falls under a quarter of it", () => {
  expect(fitRange([0, 1], 0, 0.3)).toEqual([0, 1]);
  expect(fitRange([0, 1], 0, 1.2)).toEqual([0, 2]);
  expect(fitRange([0, 10], 0, 2)).toEqual([0, 5]);
});

test("fitRange mirrors a symmetric range about zero", () => {
  expect(fitRange([-100, 100], -30, 30, true)).toEqual([-100, 100]);
  expect(fitRange([-100, 100], -20, 20, true)).toEqual([-50, 50]);
});

test("fitLinear and fitLog give the spike monitor's axis tops", () => {
  expect(fitLinear(5, 7)).toBe(10);
  expect(fitLinear(10, 2)).toBe(5);
  expect(fitLog(10, 25)).toBe(100);
});
