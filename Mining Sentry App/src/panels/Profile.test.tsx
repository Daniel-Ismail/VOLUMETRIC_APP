import { profileSeries } from "./Profile";
import { fixtureSnapshot } from "./testing";

test("profileSeries converts units", () => {
  const snap = fixtureSnapshot();
  const profile = new Float32Array(snap.arrays.profile);
  profile[0] = Number.NaN;
  profile[1] = 254;
  snap.arrays.profile = profile;

  const [xs, ys] = profileSeries(snap, "in");

  expect(xs).toHaveLength(snap.nx);
  expect(ys).toHaveLength(snap.nx);
  snap.arrays.xs.forEach((x, i) => expect(xs[i]).toBeCloseTo(x / 25.4, 9));
  expect(ys[0]).toBeNull();
  expect(ys[1]).toBeCloseTo(10, 5);
  for (let i = 2; i < ys.length; i++) {
    const v = profile[i];
    if (Number.isNaN(v)) expect(ys[i]).toBeNull();
    else expect(ys[i]).toBeCloseTo(v / 25.4, 9);
  }

  const [xmm] = profileSeries(snap, "mm");
  expect(xmm).toEqual(Array.from(snap.arrays.xs));
});
