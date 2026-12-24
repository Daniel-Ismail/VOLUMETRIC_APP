import { fireEvent, render, screen } from "@testing-library/react";
import * as capture from "../panels/capture";
import { useApp } from "../state/store";
import { LivePage } from "./LivePage";

// The scene's chunk is loaded before, so that the page's own wait for it is short.
beforeAll(async () => {
  await import("../panels/View3D");
}, 30_000);

beforeEach(() => {
  localStorage.clear();
  useApp.setState({ page: "live", maximised: {}, snapshot: null, coverage: false, mesh: false });
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("the 3D card holds the switches, the camera reset and the snapshot", async () => {
  const grab = vi.spyOn(capture, "captureView3D").mockReturnValue(new Promise(() => {}));
  render(<LivePage />);
  await screen.findByText("THE 3D VIEW NEEDS WEBGL 2");

  fireEvent.click(screen.getByRole("button", { name: /^Coverage/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Mesh/ }));
  expect(useApp.getState()).toMatchObject({ coverage: true, mesh: true });
  const before = useApp.getState().resetViewRequested;
  fireEvent.click(screen.getByRole("button", { name: "Reset view" }));
  expect(useApp.getState().resetViewRequested).toBe(before + 1);

  // No second click until the app has answered.
  const snapshot = screen.getByRole("button", { name: "Snapshot" });
  fireEvent.click(snapshot);
  fireEvent.click(snapshot);
  expect(snapshot).toBeDisabled();
  expect(grab).toHaveBeenCalledTimes(1);
});
