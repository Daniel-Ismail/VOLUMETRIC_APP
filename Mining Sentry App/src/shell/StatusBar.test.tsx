import { act, fireEvent, render, screen } from "@testing-library/react";
import type { AppInfo, Tone, Warning } from "../backend/types";
import { fixtureSnapshot } from "../panels/testing";
import { useApp } from "../state/store";
import { StatusBar } from "./StatusBar";

/** The fixture with 1284 frames, 3 bad, `footer` as the engine's item and `active` in force. */
function show(footer: [string, Tone], active: Warning[] = []) {
  const snap = fixtureSnapshot();
  useApp.setState({
    snapshot: { ...snap, frames_total: 1284, bad_frames: 3, warnings: { ...snap.warnings, footer, active } },
  });
}

beforeEach(() => {
  useApp.setState({ snapshot: null, appInfo: null, sheet: null });
});

test("shows frames, the footer warning and the data note", () => {
  show(["S2 WINDOW DIRTY", "warn"]);
  useApp.setState({ appInfo: { fallback: false, data_dir: "D:\\MiningSentry\\data" } as AppInfo });
  render(<StatusBar />);
  expect(screen.getByText("frames 1,284 · bad 3")).toBeInTheDocument();
  const status = screen.getByRole("status");
  expect(status).toHaveTextContent("S2 WINDOW DIRTY");
  expect(status).toHaveClass("text-warn");
  expect(screen.getByText("data beside the exe")).toBeInTheDocument();
  expect(screen.getByRole("contentinfo")).toHaveTextContent(
    "Space pause · R reset view · M alerts · D history · E export · A adjust · ? keys",
  );
  const keys = screen.getByRole("button", { name: "Keyboard shortcuts" });
  expect(keys).toHaveTextContent("? keys");
  fireEvent.click(keys);
  expect(useApp.getState().sheet).toBe("shortcuts");

  act(() => useApp.setState({ appInfo: { fallback: true, data_dir: "C:\\Local\\MiningSentry" } as AppInfo }));
  expect(screen.getByText("data in local app data")).toHaveAttribute("title", "C:\\Local\\MiningSentry");
});

test("the status line shows the engine's item, then every other warning in its tone", () => {
  const wander = "BELT WANDER 61 mm left";
  const noSpeed = "BELT SPEED NOT SET  ·  nothing is counted";
  show([wander, "bad"], [
    { key: "wander", text: wander, tone: "bad", since_ms: 0 },
    { key: "no-speed", text: noSpeed, tone: "warn", since_ms: 0 },
  ]);
  render(<StatusBar />);
  const status = screen.getByRole("status");
  // The warning that is the engine's item is not shown twice.
  expect(status.textContent).toBe(`${wander}  ·  ${noSpeed}`);
  expect(status).toHaveClass("text-bad");
  expect(screen.getByText(noSpeed, { normalizer: (s) => s })).toHaveClass("text-warn");
});

test("the engine's own frame counts are not repeated beside the bar's", () => {
  const noSpeed = "BELT SPEED NOT SET  ·  nothing is counted";
  show(["frames 1284  ·  bad 3", "muted"]);
  render(<StatusBar />);
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
  act(() =>
    show(["frames 1284  ·  bad 3", "muted"], [{ key: "no-speed", text: noSpeed, tone: "warn", since_ms: 0 }]),
  );
  expect(screen.getByRole("status").textContent).toBe(noSpeed);
});
