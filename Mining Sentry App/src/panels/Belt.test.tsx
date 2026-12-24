import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { backend } from "../backend";
import type { SettingsReply } from "../backend/types";
import { useApp } from "../state/store";
import { Belt } from "./Belt";
import { fixtureSnapshot, mockSettings } from "./testing";

const FLASH_BOARD = "BOARD: the box shows the board speed  ·  switch to MANUAL to type one";

beforeEach(() => {
  useApp.setState({ snapshot: fixtureSnapshot(), settings: null, toasts: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Types `text` into the field labelled `label` and presses Enter. */
function typeInto(label: RegExp, text: string) {
  const box = screen.getByLabelText(label);
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
  return box as HTMLInputElement;
}

test("a typed speed in MANUAL is sent in mm/s", async () => {
  useApp
    .getState()
    .setSettings(await mockSettings({ units: "m", time_base: "min", speed_mode: "manual" }));
  const invoke = vi.spyOn(backend(), "invoke");
  render(<Belt />);

  typeInto(/^BELT SPEED/, "120");

  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { speed: 2000 } });
});

test("ENTER in BOARD only flashes", async () => {
  useApp.getState().setSettings(await mockSettings({ speed_mode: "board" }));
  const invoke = vi.spyOn(backend(), "invoke");
  render(<Belt />);

  typeInto(/^BELT SPEED/, "120");

  expect(useApp.getState().toasts.map((t) => t.text)).toContain(FLASH_BOARD);
  expect(invoke).not.toHaveBeenCalledWith("settings_set", expect.anything());
});

test("a bad density restores the old value", async () => {
  useApp.getState().setSettings(await mockSettings({ units: "m", density: 1600 }));
  const invoke = vi.spyOn(backend(), "invoke");
  render(<Belt />);

  const box = typeInto(/^DENSITY/, "abc");

  expect(box.value).toBe("1.6");
  expect(invoke).not.toHaveBeenCalled();
});

test("RESET TOTAL calls the command and leaves its message to the footer", async () => {
  useApp.getState().setSettings(await mockSettings());
  const invoke = vi.spyOn(backend(), "invoke");
  render(<Belt />);

  fireEvent.click(screen.getByRole("button", { name: "RESET TOTAL" }));

  expect(invoke).toHaveBeenCalledWith("reset_total");
  expect(useApp.getState().toasts).toEqual([]);
});

test("a value the engine rejects puts the stored value back in the field", async () => {
  const settings = await mockSettings({ units: "m", density: 1600 });
  useApp.getState().setSettings(settings);
  const reply: SettingsReply = { settings, rejected: ["density"] };
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue(reply);
  render(<Belt />);

  const box = typeInto(/^DENSITY/, "2.5");

  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { density: 2500 } });
  await waitFor(() => expect(box.value).toBe("1.6"));
});

test("a failed change puts the stored value back in the field", async () => {
  useApp.getState().setSettings(await mockSettings({ units: "m", track_max: 50 }));
  vi.spyOn(backend(), "invoke").mockRejectedValue("the engine is gone");
  render(<Belt />);

  const box = typeInto(/^MAX WANDER/, "0.07");

  await waitFor(() => expect(box.value).toBe("0.05"));
  expect(useApp.getState().toasts.map((t) => t.text)).toContain("the engine is gone");
});

test("the stored value written differently is shown as stored, with no call", async () => {
  useApp
    .getState()
    .setSettings(await mockSettings({ units: "m", time_base: "min", speed: 2000, density: 1600 }));
  const invoke = vi.spyOn(backend(), "invoke");
  render(<Belt />);

  const density = typeInto(/^DENSITY/, "1.60");
  const speed = typeInto(/^BELT SPEED/, "120.0");

  expect(density.value).toBe("1.6");
  expect(speed.value).toBe("120");
  expect(invoke).not.toHaveBeenCalled();
});

/** Every observed box reports `width` × 400. */
function panelWidth(width: number) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe() {
        this.cb([{ contentRect: { width, height: 400 } } as ResizeObserverEntry], this as never);
      }
      disconnect() {}
    },
  );
}

test.each([
  [1200, "2"],
  [900, "1"],
])("at %i px SPEED AND FLOW and TRACKING stand in %s column(s), the actions below", async (width, columns) => {
  panelWidth(width);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  useApp.getState().setSettings(await mockSettings());
  render(<Belt />);
  const speed = screen.getByRole("region", { name: "SPEED AND FLOW" });
  const tracking = screen.getByRole("region", { name: "TRACKING" });
  const both = speed.parentElement!;
  expect(tracking.parentElement).toBe(both);
  expect(both).toHaveAttribute("data-columns", columns);
  expect(both.contains(screen.getByRole("button", { name: "DASHBOARD" }))).toBe(false);
});

test("the buttons take no second click until the app has answered", async () => {
  useApp.getState().setSettings(await mockSettings({ speed_mode: "manual", time_base: "h" }));
  const invoke = vi.spyOn(backend(), "invoke").mockReturnValue(new Promise(() => {}));
  render(<Belt />);

  for (const name of ["MANUAL", "PER HOUR", "RESET TOTAL", "SET CENTRE"]) {
    const button = screen.getByRole("button", { name });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(button).toBeDisabled();
  }

  expect(invoke.mock.calls).toEqual([
    ["settings_set", { patch: { speed_mode: "board" } }],
    ["settings_set", { patch: { time_base: "min" } }],
    ["reset_total"],
    ["set_centre"],
  ]);
});

test("DASHBOARD shows the History page and EXPORT the export sheet", async () => {
  useApp.getState().setSettings(await mockSettings());
  useApp.setState({ page: "live", sheet: null });
  render(<Belt />);
  fireEvent.click(screen.getByRole("button", { name: "DASHBOARD" }));
  expect(useApp.getState().page).toBe("history");
  fireEvent.click(screen.getByRole("button", { name: "EXPORT" }));
  expect(useApp.getState().sheet).toBe("export");
});
