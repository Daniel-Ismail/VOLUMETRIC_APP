import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { backend } from "../backend";
import type { Settings, SettingsReply } from "../backend/types";
import { useApp } from "../state/store";
import { ColourControls } from "./ColourControls";
import { fixtureSnapshot, mockSettings } from "./testing";

afterEach(() => vi.restoreAllMocks());

/** Types `text` into the field labelled `label` and presses Enter. */
function typeInto(label: RegExp, text: string) {
  const box = screen.getByLabelText(label);
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
  return box as HTMLInputElement;
}

/** Renders the row with the mock's settings and `patch`; `top` is the applied top (mm). */
async function renderWith(patch: Partial<Settings>, top?: number) {
  const settings = await mockSettings(patch);
  useApp.setState({ snapshot: { ...fixtureSnapshot(), palette: settings.palette }, toasts: [] });
  useApp.getState().setSettings(settings);
  useApp.getState().setRange(settings.range[0], top ?? settings.range[1] ?? settings.belt_height);
  render(<ColourControls />);
  return settings;
}

test("a TO not above FROM is refused with a message", async () => {
  await renderWith({ units: "mm", range: [100, 600], range_auto: false });
  const invoke = vi.spyOn(backend(), "invoke");

  const box = typeInto(/^To$/, "101");

  expect(invoke).not.toHaveBeenCalled();
  expect(useApp.getState().toasts.map((t) => [t.text, t.tone])).toEqual([
    ["colour range: TO must be above FROM", "warn"],
  ]);
  expect(box.value).toBe("600");
});

test("a typed TO turns AUTO off; a typed FROM keeps it", async () => {
  const settings = await renderWith({ units: "cm", range: [0, null], range_auto: true }, 500);
  const reply = (patch: Partial<Settings>): SettingsReply => ({
    settings: { ...settings, ...patch },
    rejected: [],
  });
  const invoke = vi
    .spyOn(backend(), "invoke")
    .mockImplementation(async (_cmd, args) => reply((args as { patch: Partial<Settings> }).patch) as never);

  typeInto(/^To$/, "40");
  expect(invoke).toHaveBeenLastCalledWith("settings_set", {
    patch: { range: [0, 400], range_auto: false },
  });

  useApp.getState().setSettings({ ...settings, range_auto: true });
  typeInto(/^From$/, "5");
  expect(invoke).toHaveBeenLastCalledWith("settings_set", { patch: { range: [50, null] } });
});

test("the row shows the palettes in their order, with the one in force", async () => {
  await renderWith({ palette: "CLASSIC" });
  const select = screen.getByRole("combobox", { name: "Palette" });
  expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual([
    "THERMAL", "CLASSIC", "BLUE", "Auto (by theme)",
  ]);
  expect(select).toHaveValue("CLASSIC");
});

test.each(["THERMAL", "CLASSIC", "BLUE", "AUTO"] as const)("choosing %s sends it once", async (palette) => {
  await renderWith({ palette: palette === "BLUE" ? "AUTO" : "BLUE" });
  const invoke = vi.spyOn(backend(), "invoke").mockReturnValue(new Promise(() => {}));
  const select = screen.getByRole("combobox", { name: "Palette" });
  fireEvent.change(select, { target: { value: palette } });
  expect(invoke.mock.calls).toEqual([["settings_set", { patch: { palette } }]]);
  // No second choice until the settings are back.
  expect(select).toBeDisabled();
});

test("Auto keeps its top when switched off and takes no second click", async () => {
  await renderWith({ range: [0, null], range_auto: true }, 500);
  const invoke = vi.spyOn(backend(), "invoke").mockReturnValue(new Promise(() => {}));
  const auto = screen.getByRole("button", { name: "Auto ON" });
  fireEvent.click(auto);
  fireEvent.click(auto);
  expect(auto).toBeDisabled();
  expect(invoke.mock.calls).toEqual([["settings_set", { patch: { range_auto: false, range: [0, 500] } }]]);
});

test("Set centre takes the load's place, once at a time", async () => {
  await renderWith({});
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue("load centre set");
  const centre = screen.getByRole("button", { name: "Set centre" });
  fireEvent.click(centre);
  expect(centre).toBeDisabled();
  expect(invoke.mock.calls).toEqual([["set_centre"]]);
  await act(async () => {});
  expect(centre).toBeEnabled();
  expect(useApp.getState().toasts).toEqual([]);
});

test("a failed Set centre is told", async () => {
  await renderWith({});
  vi.spyOn(backend(), "invoke").mockRejectedValue("the engine is gone");
  fireEvent.click(screen.getByRole("button", { name: "Set centre" }));
  await act(async () => {});
  expect(useApp.getState().toasts.map((t) => [t.text, t.tone])).toEqual([["the engine is gone", "bad"]]);
});
