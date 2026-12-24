import { sensorCentres, tentPoints, weightsAt } from "./weights";

const near = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 6));

test("a sensor weighs 1 alone, 0 at its own edge and half in the middle of an overlap", () => {
  // Footprints -600..200 and -200..600: they overlap from -200 to 200.
  const sx = sensorCentres(2, 400);
  expect(sx).toEqual([-200, 200]);
  near(weightsAt(-400, sx, 400), [1, 0]);
  near(weightsAt(-200, sx, 400), [1, 0]);
  near(weightsAt(-100, sx, 400), [0.75, 0.25]);
  near(weightsAt(0, sx, 400), [0.5, 0.5]);
  near(weightsAt(200, sx, 400), [0, 1]);
});

test("the weights at the default geometry sum to 1 across the belt", () => {
  const half = 331.37;
  const sx = sensorCentres(3, 300);
  for (let x = -631; x <= 631; x += 10) {
    expect(weightsAt(x, sx, half).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
  }
  const middle = weightsAt(0, sx, half);
  expect(middle[1]).toBeCloseTo(0.84, 2);
  expect(middle[0]).toBeCloseTo(0.08, 2);
  expect(middle[2]).toBeCloseTo(0.08, 2);
});

test("ground no sensor sees has no weight, and a sensor alone keeps 1 out to its edges", () => {
  const sx = sensorCentres(2, 1000);
  near(weightsAt(0, sx, 400), [0, 0]);
  const points = tentPoints(0, sx, 400);
  expect(points[0]).toEqual([-900, 1]);
  expect(points.at(-1)).toEqual([-100, 1]);
});

test("beside a sensor set aside its neighbour weighs 1 across the whole overlap", () => {
  const sx = sensorCentres(3, 400);
  const aside = [false, true, false];
  // The ground of S2 is -400..400; S1 ends at 0, where S3 begins.
  near(weightsAt(-300, sx, 400, aside), [1, 0, 0]);
  near(weightsAt(-10, sx, 400, aside), [1, 0, 0]);
  near(weightsAt(10, sx, 400, aside), [0, 0, 1]);
  expect(tentPoints(0, sx, 400, aside).slice(0, -1).every(([, w]) => w === 1)).toBe(true);
  // Its own curve is the one it would have in use.
  expect(tentPoints(1, sx, 400, aside)).toEqual(tentPoints(1, sx, 400));
});
