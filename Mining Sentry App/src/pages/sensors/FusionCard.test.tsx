import { render, screen, within } from "@testing-library/react";
import { fixtureSnapshot } from "../../panels/testing";
import { TOKENS } from "../../lib/theme";
import { useApp } from "../../state/store";
import { FusionCard } from "./FusionCard";

beforeEach(() => {
  localStorage.clear();
  useApp.setState({ maximised: {}, resolvedTheme: "light", snapshot: fixtureSnapshot() });
});

test("the fusion table lists singles, pairs and the fused row", () => {
  render(<FusionCard />);
  const [head, ...rows] = within(screen.getByRole("table")).getAllByRole("row");
  expect([...head.children].map((c) => c.textContent)).toEqual(["This frame", "Volume (L)", "Peak (mm)", "Share"]);
  expect(rows.map((r) => within(r).getByRole("rowheader").textContent)).toEqual([
    "S1", "S2", "S3", "S1+S2", "S2+S3", "S1+S3", "Fused",
  ]);
  expect([...rows[6].children].map((c) => c.textContent)).toEqual(["Fused", "28.08", "389", "100 %"]);
  expect([...rows[3].children].map((c) => c.textContent)).toEqual(["S1+S2", "24.61", "", ""]);
});

test("the diagram has a tent per sensor in its colour, the axis marks and the overlaps", () => {
  render(<FusionCard />);
  const tents = screen.getByLabelText("fusion weights").querySelectorAll("polygon");
  const { s1, s2, s3 } = TOKENS.light;
  expect([...tents].map((t) => t.getAttribute("fill"))).toEqual([s1, s2, s3]);
  expect(screen.getByText("overlap 1·2")).toBeInTheDocument();
  expect(screen.getByText("overlap 2·3")).toBeInTheDocument();
  expect(screen.getByText(/^Where two sensors see the same spot, the nearer one decides/)).toBeInTheDocument();
});

test("a sensor set aside is marked in the diagram and its neighbours are full in the overlaps", () => {
  const snap = fixtureSnapshot();
  // Footprints of 600 mm every 300 mm: S1 ends where S3 begins.
  snap.half_mm = 300;
  snap.aside = [false, true, false];
  useApp.setState({ snapshot: snap });
  render(<FusionCard />);
  expect(screen.getByText("S2 · set aside")).toBeInTheDocument();
  expect(screen.queryByText(/^overlap/)).toBeNull();
  const [dimmed, ...tents] = screen.getByLabelText("fusion weights").querySelectorAll("polygon");
  expect(dimmed).toHaveClass("fill-muted");
  expect(dimmed).toHaveAttribute("stroke-dasharray");
  expect(tents).toHaveLength(2);
  // Between its ends each neighbour lies at the top (y 0) all the way.
  for (const tent of tents) {
    const ys = tent.getAttribute("points")!.split(" ").slice(2, -2).map((p) => Number(p.split(",")[1]));
    expect(ys.every((y) => y === 0)).toBe(true);
    expect(tent).not.toHaveAttribute("stroke-dasharray");
  }
});
