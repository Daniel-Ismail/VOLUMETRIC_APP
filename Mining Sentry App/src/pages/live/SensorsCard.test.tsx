import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { fixtureSnapshot } from "../../panels/testing";
import { useApp } from "../../state/store";
import { SensorsCard } from "./SensorsCard";

beforeEach(() => {
  localStorage.clear();
  useApp.setState({ page: "live", maximised: {}, sheet: null, snapshot: null });
});

test("sensor rows show state and open the Sensors page", () => {
  const snap = fixtureSnapshot();
  const sensor = snap.sensors[0];
  snap.sensors = [
    { ...sensor, rate_hz: 15, age_s: 0.1, blocked: 0 },
    { ...sensor, rate_hz: 14.94, age_s: 0.1, blocked: 3 },
    { ...sensor, rate_hz: 15, age_s: 0.1, blocked: 1 },
    { ...sensor, aside: true },
    { ...sensor, rate_hz: 0, age_s: null, blocked: 0 },
  ];
  snap.aside = [false, false, false, true, false];
  snap.unit = "mm";
  snap.sensors.forEach((s, i) => (s.vol_mm3 = (i + 1) * 1.5e6));
  const text = "S2 3 zones blocked 12 s  ·  clean the window";
  snap.warnings.active = [
    { key: "dirty:2", text, tone: "bad", since_ms: 0 },
    { key: "blocked:3", text: "", tone: "bad", since_ms: 0 },
  ];
  useApp.setState({ snapshot: snap });
  render(<SensorsCard />);

  const rows = within(screen.getByRole("region", { name: "Sensors" })).getAllByRole("listitem");
  expect(rows.map((r) => [...r.children].map((c) => c.textContent).filter(Boolean))).toEqual([
    ["S1", "15.0 Hz · all zones clear", "1.50 L", "OK"],
    ["S2", "14.9 Hz · 3 zones blocked", "3.00 L", "Window dirty"],
    ["S3", "15.0 Hz · 1 zone blocked", "4.50 L", "Blocked"],
    ["S4", "set aside", "6.00 L", "Set aside"],
    ["S5", "0.0 Hz · no data", "7.50 L", "No data"],
  ]);
  // The warning's own words are on the chip.
  expect(within(rows[1]).getByText("Window dirty").closest("[title]")!.getAttribute("title")).toBe(text);

  fireEvent.click(screen.getByRole("button", { name: "Details" }));
  expect(useApp.getState().page).toBe("sensors");
});

test("under the rows stand the volumes of the sensors together", () => {
  const snap = fixtureSnapshot();
  snap.unit = "m";
  snap.kpis.volume_row = [
    ["S1", 1, "0.0268"], ["S2", 1, "0.0215"], ["S3", 1, "0.0035"],
    ["S1+S2", 1, "0.0246"], ["S2+S3", 1, "0.0250"], ["S1+S2+S3", 1, "0.0281"],
  ];
  useApp.setState({ snapshot: snap });
  render(<SensorsCard />);
  expect(screen.getByText("S1+S2 0.0246 m³").parentElement).toHaveTextContent(
    /^S1\+S2 0\.0246 m³ · S2\+S3 0\.0250 m³ · S1\+S2\+S3 0\.0281 m³$/,
  );

  // A single sensor has no combinations.
  act(() => useApp.setState({ snapshot: { ...snap, kpis: { ...snap.kpis, volume_row: [["S1", 1, "0.0268"]] } } }));
  expect(screen.queryByText(/S1\+S2/)).toBeNull();
  expect(screen.queryByText(/^S1 0/)).toBeNull();
});

test("the raw values and the tare of every sensor open as sheets, before Details", () => {
  useApp.setState({ snapshot: fixtureSnapshot() });
  render(<SensorsCard />);
  const names = screen.getAllByRole("button").map((b) => b.textContent);
  expect(names.slice(0, 3)).toEqual(["Raw values", "Tare", "Details"]);
  fireEvent.click(screen.getByRole("button", { name: "Raw values" }));
  expect(useApp.getState().sheet).toBe("raw");
  fireEvent.click(screen.getByRole("button", { name: "Tare" }));
  expect(useApp.getState().sheet).toBe("tare-all");
  expect(useApp.getState().page).toBe("live");
});
