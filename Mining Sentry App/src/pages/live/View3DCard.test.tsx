import { fireEvent, render, screen } from "@testing-library/react";
import { fixtureSnapshot } from "../../panels/testing";
import * as capture from "../../shell/captureWindow";
import { loadPageState } from "../../shell/persist";
import { useApp } from "../../state/store";
import { View3DCard } from "./View3DCard";

// The scene's chunk is loaded before, so that the card's own wait for it is short.
beforeAll(async () => {
  await import("../../panels/View3D");
}, 30_000);

beforeEach(() => {
  localStorage.clear();
  useApp.setState({ page: "live", maximised: {}, sheet: null, snapshot: null, coverage: false, mesh: false });
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("the 3D card holds the switches, the camera reset and the snapshot", async () => {
  const grab = vi.spyOn(capture, "captureWindow").mockReturnValue(new Promise(() => {}));
  render(<View3DCard />);
  await screen.findByText("THE 3D VIEW NEEDS WEBGL 2");

  fireEvent.click(screen.getByRole("button", { name: /^Coverage/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Mesh/ }));
  expect(useApp.getState()).toMatchObject({ coverage: true, mesh: true });
  expect(loadPageState()).toMatchObject({ coverage: true, mesh: true });
  fireEvent.click(screen.getByRole("button", { name: /^Mesh/ }));
  expect(loadPageState()).toMatchObject({ coverage: true, mesh: false });
  const before = useApp.getState().resetViewRequested;
  fireEvent.click(screen.getByRole("button", { name: "Reset view" }));
  expect(useApp.getState().resetViewRequested).toBe(before + 1);

  // No second click until the app has answered.
  const snapshot = screen.getByRole("button", { name: "Snapshot" });
  // By this mark the picture finds it.
  expect(snapshot).toHaveAttribute("data-snapshot-button");
  fireEvent.click(snapshot);
  fireEvent.click(snapshot);
  expect(snapshot).toBeDisabled();
  expect(grab).toHaveBeenCalledTimes(1);
});

test("Adjust stands before Reset view and opens its sheet", () => {
  render(<View3DCard />);
  const adjust = screen.getByRole("button", { name: "Adjust" });
  expect(adjust.nextElementSibling).toBe(screen.getByRole("button", { name: "Reset view" }));
  fireEvent.click(adjust);
  expect(useApp.getState().sheet).toBe("adjust");
});

test("the card carries the picture's subtitle and the message over the view", () => {
  const snap = fixtureSnapshot();
  useApp.setState({ snapshot: { ...snap, overlay: null } });
  const { rerender } = render(<View3DCard />);
  const card = screen.getByRole("region", { name: "Belt in 3D" });
  expect(card.querySelector("header")).toHaveTextContent(snap.subtitle_3d.replace(/\s+/g, " "));
  expect(screen.queryByRole("status")).toBeNull();

  useApp.setState({ snapshot: { ...snap, overlay: "NO DATA" } });
  rerender(<View3DCard />);
  expect(screen.getByRole("status")).toHaveTextContent("NO DATA");
});
