import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { backend } from "../../backend";
import type { SettingsReply } from "../../backend/types";
import { fixtureSnapshot, mockSettings } from "../../panels/testing";
import { useApp } from "../../state/store";
import { SpeedControls } from "./SpeedControls";

const FLASH_BOARD = "BOARD: the box shows the board speed  ·  switch to MANUAL to type one";
const FLASH_SENSORS = "SENSORS: the box shows the measured speed  ·  switch to MANUAL to type one";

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

test("speed controls send the settings", async () => {
  useApp.getState().setSettings(await mockSettings({ units: "m", time_base: "min", speed_mode: "manual" }));
  const invoke = vi.spyOn(backend(), "invoke").mockReturnValue(new Promise(() => {}));
  render(<SpeedControls />);

  expect(screen.getByRole("button", { name: "MANUAL" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "MANUAL" }));
  expect(invoke).not.toHaveBeenCalled();

  typeInto(/^BELT SPEED \(m\/min\)/, "2000");
  expect(invoke).toHaveBeenLastCalledWith("settings_set", { patch: { speed: (2000 * 1000) / 60 } });
  fireEvent.click(screen.getByRole("button", { name: "BOARD" }));
  expect(invoke).toHaveBeenLastCalledWith("settings_set", { patch: { speed_mode: "board" } });
  fireEvent.click(screen.getByRole("button", { name: "PER HOUR" }));
  expect(invoke).toHaveBeenLastCalledWith("settings_set", { patch: { time_base: "h" } });
  typeInto(/^DENSITY \(t\/m³\)/, "1.6");
  expect(invoke).toHaveBeenLastCalledWith("settings_set", { patch: { density: 1600 } });
});

test("speed and density out of range are refused, and empty ones clear them", async () => {
  useApp
    .getState()
    .setSettings(await mockSettings({ units: "m", time_base: "min", speed: 2000, density: 1600 }));
  const invoke = vi.spyOn(backend(), "invoke").mockReturnValue(new Promise(() => {}));
  render(<SpeedControls />);

  // 50000 mm/s is 3000 m/min; 30000 kg/m³ is 30 t/m³.
  expect(typeInto(/^BELT SPEED/, "3001").value).toBe("120");
  expect(typeInto(/^BELT SPEED/, "-1").value).toBe("120");
  expect(typeInto(/^DENSITY/, "30.1").value).toBe("1.6");
  expect(typeInto(/^DENSITY/, "0").value).toBe("1.6");
  expect(typeInto(/^DENSITY/, "abc").value).toBe("1.6");
  expect(invoke).not.toHaveBeenCalled();

  typeInto(/^BELT SPEED/, "");
  typeInto(/^DENSITY/, "");
  expect(invoke.mock.calls).toEqual([
    ["settings_set", { patch: { speed: 0 } }],
    ["settings_set", { patch: { density: null } }],
  ]);
});

test.each([
  ["board", FLASH_BOARD],
  ["sensors", FLASH_SENSORS],
] as const)("ENTER in %s only flashes", async (speed_mode, flash) => {
  useApp.getState().setSettings(await mockSettings({ speed_mode }));
  const invoke = vi.spyOn(backend(), "invoke");
  render(<SpeedControls />);

  const box = screen.getByLabelText(/^BELT SPEED/);
  expect(box).toHaveAttribute("readonly");
  fireEvent.keyDown(box, { key: "Enter" });

  expect(useApp.getState().toasts.map((t) => t.text)).toEqual([flash]);
  expect(invoke).not.toHaveBeenCalled();
});

test("a value the engine rejects puts the stored value back in the field", async () => {
  const settings = await mockSettings({ units: "m", density: 1600 });
  useApp.getState().setSettings(settings);
  const reply: SettingsReply = { settings, rejected: ["density"] };
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue(reply);
  render(<SpeedControls />);

  const box = typeInto(/^DENSITY/, "2.5");

  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { density: 2500 } });
  await waitFor(() => expect(box.value).toBe("1.6"));
});

test("the stored value written differently is shown as stored, with no call", async () => {
  useApp
    .getState()
    .setSettings(await mockSettings({ units: "m", time_base: "min", speed: 2000, density: 1600 }));
  const invoke = vi.spyOn(backend(), "invoke");
  render(<SpeedControls />);

  expect(typeInto(/^DENSITY/, "1.60").value).toBe("1.6");
  expect(typeInto(/^BELT SPEED/, "120.0").value).toBe("120");
  expect(invoke).not.toHaveBeenCalled();
});

test("the buttons take no second click until the app has answered", async () => {
  useApp.getState().setSettings(await mockSettings({ speed_mode: "manual", time_base: "h" }));
  const invoke = vi.spyOn(backend(), "invoke").mockReturnValue(new Promise(() => {}));
  render(<SpeedControls />);

  for (const name of ["BOARD", "PER MIN"]) {
    const button = screen.getByRole("button", { name });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(button).toBeDisabled();
  }

  expect(invoke.mock.calls).toEqual([
    ["settings_set", { patch: { speed_mode: "board" } }],
    ["settings_set", { patch: { time_base: "min" } }],
  ]);
});
