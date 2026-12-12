import { fireEvent, render, screen } from "@testing-library/react";
import { backend } from "../backend";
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
