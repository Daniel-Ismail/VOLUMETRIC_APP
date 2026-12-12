import { getDefaultNormalizer, render, screen, within } from "@testing-library/react";
import { useApp } from "../state/store";
import { KeyFigures } from "./KeyFigures";
import { fixtureSnapshot, mockSettings } from "./testing";

/** Texts as published: some carry two spaces. */
const exact = { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) };

beforeEach(async () => {
  useApp.setState({ snapshot: null, settings: null, toasts: [] });
  useApp.getState().setSettings(await mockSettings());
});

test("renders the six figures and the volume strip from the snapshot", () => {
  const snap = fixtureSnapshot();
  useApp.setState({ snapshot: snap });
  render(<KeyFigures />);

  const t = snap.kpis.texts;
  const figures: [string, string][] = [
    ["PEAK", t.peak],
    ["MEAN", t.mean],
    ["OCCUPIED", t.occupied],
    ["VOLUME", t.volume],
    ["FLOW", t.flow],
    ["PROFILE", t.profile],
  ];
  for (const [name, text] of figures) {
    const tile = screen.getByRole("group", { name });
    expect(within(tile).getByText(text, exact)).toBeInTheDocument();
  }

  const strip = screen.getByRole("list", { name: "VOLUME per sensor" });
  const columns = within(strip).getAllByRole("listitem");
  expect(columns).toHaveLength(snap.kpis.volume_row.length);
  snap.kpis.volume_row.forEach(([name, , text], i) => {
    expect(within(columns[i]).getByText(name)).toBeInTheDocument();
    expect(within(columns[i]).getByText(text, exact)).toBeInTheDocument();
  });

  const health = screen.getByRole("region", { name: "S1" });
  expect(within(health).getByText(snap.sensors[0].health[0], exact)).toBeInTheDocument();
});
