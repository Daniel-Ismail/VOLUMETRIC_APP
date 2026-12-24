import { axisTicks, labelStep, tickLabel } from "./ticks";

test("tick helpers", () => {
  expect(axisTicks(-720, 720, 200)).toEqual([-600, -400, -200, 0, 200, 400, 600]);
  expect(axisTicks(-100, 250, 200)).toEqual([0, 200]);
  expect(axisTicks(0, 800, 100)).toHaveLength(9);
  expect(axisTicks(0, 0.5, 200)).toEqual([0]);
  expect(tickLabel(200, "cm")).toBe("20.0");
  expect(tickLabel(-200, "mm")).toBe("-200");
});

test("labels are thinned to round multiples when the ticks are too close", () => {
  expect(labelStep(100, 60)).toBe(100);
  expect(labelStep(100, 150)).toBe(200);
  expect(labelStep(200, 700)).toBe(1000);
});
