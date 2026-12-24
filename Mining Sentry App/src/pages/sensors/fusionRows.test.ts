import { fixtureSnapshot } from "../../panels/testing";
import { fusionRows } from "./fusionRows";

test("singles have a volume, a peak and a share, pairs a volume, then comes the fused surface", () => {
  const snap = fixtureSnapshot();
  expect(fusionRows(snap)).toEqual([
    { name: "S1", volume: "26.80", peak: "359", share: "38 %" },
    { name: "S2", volume: "21.54", peak: "360", share: "23 %" },
    { name: "S3", volume: "3.47", peak: "38", share: "38 %" },
    { name: "S1+S2", volume: "24.61", peak: "", share: "" },
    { name: "S2+S3", volume: "25.02", peak: "", share: "" },
    { name: "S1+S3", volume: "30.27", peak: "", share: "" },
    { name: "Fused", volume: "28.08", peak: "389", share: "100 %" },
  ]);
});

test("a sensor set aside keeps its row without a share", () => {
  const snap = fixtureSnapshot();
  snap.aside = [false, true, false];
  expect(fusionRows(snap)[1]).toEqual({ name: "S2", volume: "21.54", peak: "360", share: "—" });
});

test("with two sensors their pair stays beside the fused row", () => {
  const snap = fixtureSnapshot();
  snap.kpis.volume_row = [["S1", 1, "a"], ["S2", 1, "b"], ["S1+S2", 1, "c"]];
  expect(fusionRows(snap).map((r) => r.name)).toEqual(["S1", "S2", "S1+S2", "Fused"]);
});
