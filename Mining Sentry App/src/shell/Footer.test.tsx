import { render, screen } from "@testing-library/react";
import type { Snapshot, Tone, Warning } from "../backend/types";
import { fixtureSnapshot } from "../panels/testing";
import { useApp } from "../state/store";
import { Footer } from "./Footer";

/** The fixture with `footer` as the engine's item and `active` as the warnings in force. */
function snapshotWith(footer: [string, Tone], active: Warning[]): Snapshot {
  const snap = fixtureSnapshot();
  return { ...snap, warnings: { ...snap.warnings, footer, active } };
}

afterEach(() => {
  useApp.setState({ snapshot: null });
});

test("the status line shows the engine's item, then every other warning in its tone", () => {
  const wander = "BELT WANDER 61 mm left";
  const noSpeed = "BELT SPEED NOT SET  ·  nothing is counted";
  useApp.setState({
    snapshot: snapshotWith([wander, "bad"], [
      { key: "wander", text: wander, tone: "bad", since_ms: 0 },
      { key: "no-speed", text: noSpeed, tone: "warn", since_ms: 0 },
    ]),
  });
  render(<Footer />);
  const status = screen.getByRole("status");
  expect(status).toHaveTextContent(`${wander}  ·  ${noSpeed}`, { normalizeWhitespace: false });
  expect(status).toHaveClass("text-bad");
  const extra = screen.getByText(noSpeed, { normalizer: (s) => s });
  expect(extra).toHaveClass("text-warn");
  // The warning that is the engine's item is not shown twice.
  expect(status.textContent!.split(wander)).toHaveLength(2);
});

test("with no warnings in force the status line is the engine's item alone, as before", () => {
  useApp.setState({ snapshot: snapshotWith(["frames 90  ·  bad 0", "muted"], []) });
  render(<Footer />);
  const status = screen.getByRole("status");
  expect(status.innerHTML).toBe("frames 90  ·  bad 0");
  expect(status).toHaveClass("text-muted");
});
