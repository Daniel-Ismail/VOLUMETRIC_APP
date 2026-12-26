import { fireEvent, render, screen, within } from "@testing-library/react";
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
  const text = "S2 3 zones blocked 12 s  ·  clean the window";
  snap.warnings.active = [
    { key: "dirty:2", text, tone: "bad", since_ms: 0 },
    { key: "blocked:3", text: "", tone: "bad", since_ms: 0 },
  ];
  useApp.setState({ snapshot: snap });
  render(<SensorsCard />);

  const rows = within(screen.getByRole("region", { name: "Sensors" })).getAllByRole("listitem");
  expect(rows.map((r) => [...r.children].map((c) => c.textContent).filter(Boolean))).toEqual([
    ["S1", "15.0 Hz · all zones clear", "OK"],
    ["S2", "14.9 Hz · 3 zones blocked", "Window dirty"],
    ["S3", "15.0 Hz · 1 zone blocked", "Blocked"],
    ["S4", "set aside", "Set aside"],
    ["S5", "0.0 Hz · no data", "No data"],
  ]);
  // The warning's own words are on the chip.
  expect(within(rows[1]).getByText("Window dirty").closest("[title]")!.getAttribute("title")).toBe(text);

  fireEvent.click(screen.getByRole("button", { name: "Details" }));
  expect(useApp.getState().page).toBe("sensors");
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
