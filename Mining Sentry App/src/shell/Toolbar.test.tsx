import { fireEvent, render, screen } from "@testing-library/react";
import { backend } from "../backend";
import * as capture from "../panels/capture";
import { fixtureSnapshot } from "../panels/testing";
import { useApp } from "../state/store";
import { Toolbar } from "./Toolbar";

beforeEach(() => {
  useApp.setState({ snapshot: fixtureSnapshot(), toasts: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("PAUSE and SNAPSHOT take no second click until the app has answered", () => {
  const invoke = vi.spyOn(backend(), "invoke").mockReturnValue(new Promise(() => {}));
  const grab = vi.spyOn(capture, "captureView3D").mockResolvedValue("AAAA");
  render(<Toolbar onShortcuts={() => {}} />);

  const pause = screen.getByRole("button", { name: "❚❚ PAUSE" });
  fireEvent.click(pause);
  fireEvent.click(pause);
  const snapshot = screen.getByRole("button", { name: "SNAPSHOT" });
  fireEvent.click(snapshot);
  fireEvent.click(snapshot);

  expect(pause).toBeDisabled();
  expect(snapshot).toBeDisabled();
  expect(invoke.mock.calls).toEqual([["pause", { on: true }]]);
  expect(grab).toHaveBeenCalledTimes(1);
});
