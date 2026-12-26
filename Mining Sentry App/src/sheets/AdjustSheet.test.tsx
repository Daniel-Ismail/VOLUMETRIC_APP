import { act, fireEvent, getDefaultNormalizer, render, screen, within } from "@testing-library/react";
import { backend } from "../backend";
import type { Settings } from "../backend/types";
import { fixtureSnapshot, mockSettings } from "../panels/testing";
import { useApp } from "../state/store";
import { AdjustSheet } from "./AdjustSheet";

/** Opens the sheet with the mock's settings and `patch`; every change comes back as sent. */
async function open(patch: Partial<Settings> = {}) {
  let settings = await mockSettings(patch);
  useApp.getState().setSettings(settings);
  useApp.setState({ snapshot: fixtureSnapshot(), sheet: "adjust", dialog: null, toasts: [] });
  const invoke = vi.spyOn(backend(), "invoke").mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    if (cmd !== "settings_set") return null as never;
    settings = { ...settings, ...(args as { patch: Partial<Settings> }).patch };
    return { settings, rejected: [] } as never;
  });
  render(<AdjustSheet />);
  return { sheet: screen.getByRole("dialog", { name: "Adjust" }), invoke };
}

const section = (name: string) => within(screen.getByRole("region", { name }));

afterEach(() => {
  vi.restoreAllMocks();
});

test("the four sections stand in order, each with its controls", async () => {
  const { sheet } = await open({ units: "cm" });
  expect(sheet).toHaveStyle({ width: "560px" });
  expect(within(sheet).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
    "Colour", "Filter", "Belt", "Display",
  ]);
  expect(section("Colour").getByRole("combobox", { name: "Palette" })).toBeInTheDocument();
  expect(section("Filter").getAllByRole("slider")).toHaveLength(3);
  expect(section("Belt").getByLabelText("Belt height (cm)")).toBeInTheDocument();
  expect(section("Belt").getByLabelText("Spacing (cm)")).toBeInTheDocument();
  expect(section("Display").getByRole("combobox", { name: "Units" })).toHaveValue("cm");
  expect(section("Display").getByLabelText("Samples")).toBeInTheDocument();
});

test("the filter switch turns the filter off", async () => {
  const { invoke } = await open();
  const exact = { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) };
  await act(async () => fireEvent.click(section("Filter").getByText("FILTER  ON", exact)));
  expect(invoke.mock.calls).toEqual([["filter_set", { on: false }]]);
});

test("the belt, the units and the time base write their settings", async () => {
  const { invoke } = await open({ units: "cm", time_base: "min" });
  fireEvent.change(section("Belt").getByLabelText("Belt height (cm)"), { target: { value: "85" } });
  await act(async () => fireEvent.click(section("Belt").getByRole("button", { name: "Apply" })));
  await act(async () => fireEvent.click(section("Display").getByRole("button", { name: "per hour" })));
  await act(async () =>
    fireEvent.change(section("Display").getByRole("combobox", { name: "Units" }), { target: { value: "mm" } }),
  );
  expect(invoke.mock.calls.map(([, args]) => (args as { patch: unknown }).patch)).toEqual([
    { belt_height: 850 }, { time_base: "h" }, { units: "mm" },
  ]);
  expect(section("Belt").getByLabelText("Belt height (mm)")).toHaveValue("850");
});

test("the time base takes no second click until the settings are back", async () => {
  const { invoke } = await open({ time_base: "min" });
  invoke.mockReturnValue(new Promise(() => {}));
  const base = within(section("Display").getByRole("group", { name: "Time base" }));
  expect(base.getAllByRole("button").map((b) => b.textContent)).toEqual(["per min", "per hour"]);
  const hour = base.getByRole("button", { name: "per hour" });
  fireEvent.click(hour);
  fireEvent.click(hour);
  expect(hour).toBeDisabled();
  expect(invoke.mock.calls).toEqual([["settings_set", { patch: { time_base: "h" } }]]);
});

test("Escape closes the sheet from a slider, and is a field's own while text may be typed in it", async () => {
  await open({ units: "cm" });
  const field = section("Belt").getByLabelText("Belt height (cm)");
  field.focus();
  fireEvent.keyDown(field, { key: "Escape" });
  expect(useApp.getState().sheet).toBe("adjust");
  const slider = section("Filter").getAllByRole("slider")[0];
  slider.focus();
  fireEvent.keyDown(slider, { key: "Escape" });
  expect(useApp.getState().sheet).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("before the first snapshot the sheet waits", () => {
  useApp.setState({ snapshot: null, sheet: "adjust" });
  render(<AdjustSheet />);
  expect(screen.getByRole("dialog", { name: "Adjust" })).toBeInTheDocument();
  expect(screen.queryByRole("heading", { level: 3 })).toBeNull();
});
