import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { EventHead } from "../../backend/types";
import { fixtureSnapshot } from "../../panels/testing";
import { useApp } from "../../state/store";
import { RecentCard } from "./RecentCard";

beforeEach(() => {
  localStorage.clear();
  useApp.setState({ page: "live", maximised: {}, snapshot: null });
});

test("recent shows three events and opens Alerts", () => {
  const snap = fixtureSnapshot();
  const event = (h: number, text: string): EventHead => ({ t_ms: new Date(2026, 11, 24, h, 2, 10).getTime(), kind: "tare", text });
  snap.events_recent = [event(9, "Tare taken"), event(8, "Export written"), event(7, "Total reset"), event(6, "Fourth")];
  useApp.setState({ snapshot: snap });
  render(<RecentCard />);

  const items = within(screen.getByRole("region", { name: "Recent" })).getAllByRole("listitem");
  expect(items.map((i) => i.textContent)).toEqual([
    "09:02:10 Tare taken", "08:02:10 Export written", "07:02:10 Total reset",
  ]);

  fireEvent.click(screen.getByRole("button", { name: "All events" }));
  expect(useApp.getState().page).toBe("alerts");

  act(() => useApp.setState({ snapshot: { ...snap, events_recent: [] } }));
  expect(screen.getByText("No events yet")).toBeInTheDocument();
});
