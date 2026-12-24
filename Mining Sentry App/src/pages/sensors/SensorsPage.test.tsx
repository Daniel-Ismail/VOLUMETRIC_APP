import { act, fireEvent, render, screen } from "@testing-library/react";
import { fixtureSnapshot, mockSettings } from "../../panels/testing";
import { useApp } from "../../state/store";
import { SensorsPage } from "./SensorsPage";

const CARDS = [
  "Sensor 1", "Sensor 2", "Sensor 3", "Fusion in the overlaps", "Outlier filter", "Tare", "Serial console",
];

beforeEach(async () => {
  localStorage.clear();
  useApp.setState({ page: "sensors", maximised: {}, sheet: null, snapshot: fixtureSnapshot() });
  useApp.getState().setSettings(await mockSettings());
});

test("a maximised card hides the others; nothing can be closed", () => {
  render(<SensorsPage />);
  const cards = CARDS.map((name) => screen.getByRole("region", { name }));
  expect(screen.queryByRole("button", { name: /close/i })).toBeNull();
  for (const [i, name] of CARDS.entries()) {
    fireEvent.click(screen.getByRole("button", { name: `Maximise ${name}` }));
    expect(cards.map((c) => c.classList.contains("hidden"))).toEqual(CARDS.map((_, j) => j !== i));
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
  }
  expect(cards.every((c) => !c.classList.contains("hidden"))).toBe(true);
});

test("every card is there before the first snapshot", () => {
  useApp.setState({ snapshot: null, settings: null });
  render(<SensorsPage />);
  for (const name of CARDS) expect(screen.getByRole("region", { name })).toBeInTheDocument();
});

test("leaving the page closes its sheet and no other", () => {
  const { unmount } = render(<SensorsPage />);
  act(() => useApp.getState().openSheet("tare-1"));
  unmount();
  expect(useApp.getState().sheet).toBeNull();
  const again = render(<SensorsPage />);
  act(() => useApp.getState().openSheet("connection"));
  again.unmount();
  expect(useApp.getState().sheet).toBe("connection");
});
