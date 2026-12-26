import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { backend } from "../../backend";
import type { AppInfo, Settings, SettingsReply } from "../../backend/types";
import { followTheme } from "../../lib/theme";
import { fixtureSnapshot, mockSettings } from "../../panels/testing";
import { useApp } from "../../state/store";
import { SettingsPage } from "./SettingsPage";

const HOME = "C:\\Users\\op\\AppData\\Local\\MiningSentry";
const INFO: AppInfo = {
  version: "0.1.0",
  exe_dir: "D:\\MiningSentry",
  data_dir: HOME,
  exports_dir: `${HOME}\\exports`,
  fallback: false,
  log_path: `${HOME}\\mining_sentry.log`,
  webview2_version: null,
  engine_bundled: false,
  build: "0.1.0 release",
  store_ok: true,
  data_bytes: 2_100_000_000,
  baud: 921600,
};
const FALLBACK = "Data beside the program could not be written; this folder is used instead.";
const STORE_FAILED = "database could not be opened · nothing is stored";

beforeEach(() => {
  localStorage.clear();
  useApp.setState({
    page: "settings", maximised: {}, sheet: null, snapshot: fixtureSnapshot(), settings: null, appInfo: INFO,
    toasts: [], theme: "dark", resolvedTheme: "dark",
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * Shows the page with the mock's settings and `patch`. Every settings change is taken as sent and
 * comes back with the record; the other commands are answered by the mock.
 */
async function show(patch: Partial<Settings> = {}) {
  let settings = await mockSettings(patch);
  useApp.getState().setSettings(settings);
  const b = backend();
  const real = b.invoke.bind(b);
  const invoke = vi.spyOn(b, "invoke").mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    if (cmd !== "settings_set") return (await real(cmd, args)) as never;
    settings = { ...settings, ...(args as { patch: Partial<Settings> }).patch };
    return { settings, rejected: [] } as never;
  });
  const view = render(<SettingsPage />);
  // The connection card has read its ports.
  await screen.findByRole("option", { name: "COM3 · USB Serial Device" });
  invoke.mockClear();
  return { invoke, ...view };
}

const card = (name: string) => within(screen.getByRole("region", { name }));
const field = (label: RegExp | string) => screen.getByLabelText(label) as HTMLInputElement;

function typeInto(label: RegExp | string, text: string) {
  const box = field(label);
  fireEvent.change(box, { target: { value: text } });
  return box;
}

/** Types `text` into a field, presses Enter and lets the answer in. */
async function enter(label: RegExp | string, text: string) {
  const box = typeInto(label, text);
  await act(async () => fireEvent.keyDown(box, { key: "Enter" }));
  return box;
}

const click = (el: HTMLElement) => act(async () => void fireEvent.click(el));
const toasts = () => useApp.getState().toasts.map((t) => [t.text, t.tone]);
const sent = (invoke: { mock: { calls: unknown[][] } }) =>
  invoke.mock.calls.filter(([cmd]) => cmd === "settings_set").map(([, args]) => (args as { patch: unknown }).patch);

test("the cards stand in two columns and none can be maximised or closed", async () => {
  await show();
  const [left, right] = [...screen.getByRole("region", { name: "Belt" }).parentElement!.parentElement!.children];
  const names = (col: Element) => within(col as HTMLElement).getAllByRole("heading", { level: 3 })
    .filter((h) => h.id !== "").map((h) => h.textContent);
  expect(names(left)).toEqual(["Belt", "Data", "About"]);
  expect(names(right)).toEqual(["Display", "Connection"]);
  expect(screen.queryByRole("button", { name: /maximise|restore|close/i })).toBeNull();
});

test("every card is there before the settings arrive", async () => {
  vi.spyOn(backend(), "invoke").mockReturnValue(new Promise(() => {}));
  useApp.setState({ snapshot: null, appInfo: null });
  render(<SettingsPage />);
  for (const name of ["Belt", "Display", "Data", "Connection", "About"]) {
    expect(screen.getByRole("region", { name })).toBeInTheDocument();
  }
  expect(card("About").getAllByText("—")).toHaveLength(5);
});

test("theme and palette choices send settings", async () => {
  const { invoke } = await show({ theme: "dark", palette: "AUTO" });
  const theme = within(screen.getByRole("group", { name: "Theme" }));
  expect(theme.getAllByRole("button").map((b) => b.textContent)).toEqual(["Light", "Dark", "Follow Windows"]);
  await click(theme.getByRole("button", { name: "Follow Windows" }));
  expect(sent(invoke)).toEqual([{ theme: "system" }]);
  expect(theme.getByRole("button", { name: "Follow Windows" })).toHaveAttribute("aria-pressed", "true");

  const palette = within(screen.getByRole("group", { name: "Palette" }));
  expect(palette.getAllByRole("button").map((b) => b.textContent)).toEqual([
    "THERMAL", "CLASSIC", "BLUE", "Auto (by theme)",
  ]);
  await click(palette.getByRole("button", { name: "BLUE" }));
  expect(sent(invoke)).toEqual([{ theme: "system" }, { palette: "BLUE" }]);
});

test("the theme choice reaches the document", async () => {
  await show({ theme: "dark" });
  let stop = () => {};
  act(() => {
    stop = followTheme();
  });
  try {
    expect(document.documentElement.dataset.theme).toBe("dark");
    await click(screen.getByRole("button", { name: "Light" }));
    expect(document.documentElement.dataset.theme).toBe("light");
  } finally {
    stop();
    document.documentElement.dataset.theme = "dark";
  }
});

test("site name and daily reset are saved", async () => {
  const { invoke } = await show({ site_name: "", daily_reset: null });
  const name = await enter("Site name", "Mine A");
  fireEvent.blur(name);
  expect(sent(invoke)).toEqual([{ site_name: "Mine A" }]);
  expect(name.value).toBe("Mine A");

  const time = field("Daily total reset time");
  expect(time).toBeDisabled();
  expect(time.value).toBe("06:00");
  expect(screen.getByText("The counted total starts again at this time every day, from the next time on.")).toBeInTheDocument();
  await click(screen.getByRole("button", { name: "Daily total reset OFF" }));
  expect(sent(invoke).at(-1)).toEqual({ daily_reset: "06:00" });
  expect(time).toBeEnabled();
  await click(screen.getByRole("button", { name: "Daily total reset ON" }));
  expect(sent(invoke).at(-1)).toEqual({ daily_reset: null });
  expect(time).toBeDisabled();
});

test("a new reset time is sent once it is typed in full", async () => {
  const { invoke } = await show({ daily_reset: "06:00" });
  // The field gives a time after every digit: one passed on the way must not reset the total.
  const time = typeInto("Daily total reset time", "07:00");
  fireEvent.change(time, { target: { value: "07:30" } });
  expect(sent(invoke)).toEqual([]);
  await act(async () => fireEvent.blur(time));
  expect(sent(invoke)).toEqual([{ daily_reset: "07:30" }]);
  await enter("Daily total reset time", "21:15");
  expect(sent(invoke).at(-1)).toEqual({ daily_reset: "21:15" });

  // An emptied field and Escape bring back the time in force.
  await act(async () => fireEvent.blur(typeInto("Daily total reset time", "")));
  expect(time.value).toBe("21:15");
  fireEvent.keyDown(typeInto("Daily total reset time", "05:00"), { key: "Escape" });
  expect(time.value).toBe("21:15");
  expect(sent(invoke)).toHaveLength(2);
});

test("a site name is left as it was on Escape and shown as the app keeps it", async () => {
  const { invoke } = await show({ site_name: "Mine A" });
  const box = typeInto("Site name", "x");
  fireEvent.keyDown(box, { key: "Escape" });
  expect(box.value).toBe("Mine A");
  expect(sent(invoke)).toEqual([]);

  const kept = { ...useApp.getState().settings!, site_name: "Mine B" };
  invoke.mockResolvedValueOnce({ settings: kept, rejected: [] } as never);
  await act(async () => fireEvent.blur(typeInto("Site name", "  Mine B  ")));
  expect(box.value).toBe("Mine B");
  invoke.mockRejectedValueOnce("the engine is gone");
  await enter("Site name", "Mine C");
  expect(box.value).toBe("Mine B");
  expect(toasts()).toEqual([["the engine is gone", "bad"]]);
});

test("the data card shows the database size and folders", async () => {
  const { invoke } = await show();
  const data = card("Data");
  expect(data.getByText("open · 2.1 GB")).toHaveClass("text-ok");
  for (const path of [HOME, `${HOME}\\exports`, `${HOME}\\recordings`]) {
    expect(data.getByText(path)).toHaveAttribute("title", path);
  }
  expect(data.queryByText(FALLBACK)).toBeNull();
  for (const kind of ["data", "exports", "recordings"]) {
    await click(data.getByRole("button", { name: `Open the ${kind} folder` }));
    expect(invoke).toHaveBeenLastCalledWith("open_folder", { kind });
  }
  // The folder that opens is the answer.
  expect(toasts()).toEqual([]);
  invoke.mockRejectedValueOnce("could not create the export folder: access denied");
  await click(data.getByRole("button", { name: "Open the exports folder" }));
  expect(toasts()).toEqual([["could not create the export folder: access denied", "bad"]]);
});

test("the data card tells of the fallback folder and of a database that is not open", async () => {
  useApp.setState({ appInfo: { ...INFO, fallback: true, store_ok: false } });
  await show();
  expect(card("Data").getByText(FALLBACK)).toBeInTheDocument();
  expect(card("Data").getByText(STORE_FAILED)).toHaveClass("text-bad");
  expect(card("Data").queryByText(/^open · /)).toBeNull();
});

test("retention days out of range or not whole are refused", async () => {
  const { invoke } = await show({ retention_days: 30 });
  for (const text of ["400", "12.5", "0", ""]) expect((await enter("Retention (days)", text)).value).toBe("30");
  expect(toasts()).toEqual(Array(4).fill(["retention: 1 .. 365 days", "warn"]));
  expect(invoke).not.toHaveBeenCalled();
  await enter("Retention (days)", "90");
  expect(sent(invoke)).toEqual([{ retention_days: 90 }]);
});

test("the About card names the build and the engine, and opens the log", async () => {
  const { invoke } = await show();
  const about = card("About");
  const row = (name: string) => about.getByText(name).nextElementSibling!.textContent;
  expect(["Version", "Build", "WebView2", "Engine", "Log"].map(row)).toEqual([
    "0.1.0", "0.1.0 release", "not found", "from Windows", INFO.log_path,
  ]);
  await click(about.getByRole("button", { name: "Open the log" }));
  expect(invoke).toHaveBeenLastCalledWith("open_folder", { kind: "log" });
  act(() => useApp.setState({ appInfo: { ...INFO, webview2_version: "131.0.2903.70", engine_bundled: true } }));
  expect([row("WebView2"), row("Engine")]).toEqual(["131.0.2903.70", "bundled"]);
});

test("Apply sends height and spacing in mm", async () => {
  const { invoke } = await show({ units: "cm" });
  typeInto("Belt height (cm)", "85");
  typeInto("Spacing (cm)", "35");
  await click(screen.getByRole("button", { name: "Apply" }));
  expect(sent(invoke)).toEqual([{ belt_height: 850, spacing: 350 }]);
});

test("Enter in one field leaves the other field's typed value for Apply", async () => {
  const { invoke } = await show({ units: "cm" });
  typeInto("Belt height (cm)", "85");
  await enter("Spacing (cm)", "45");
  expect(sent(invoke)).toEqual([{ spacing: 450 }]);
  expect(useApp.getState().settings?.spacing).toBe(450);
  await click(screen.getByRole("button", { name: "Apply" }));
  expect(sent(invoke)).toEqual([{ spacing: 450 }, { belt_height: 850 }]);
});

/** Holds back the answer to every settings change from here on; the function returned lets the oldest in. */
function hold(invoke: Awaited<ReturnType<typeof show>>["invoke"]) {
  const answer = invoke.getMockImplementation()!;
  const held: (() => void)[] = [];
  invoke.mockImplementation((cmd: string, args?: Record<string, unknown>) =>
    cmd === "settings_set"
      ? new Promise<never>((resolve, reject) => held.push(() => void answer(cmd, args).then(resolve as never, reject)))
      : answer(cmd, args),
  );
  return () => act(async () => held.shift()!());
}

test("Apply waits for a field's change on its way and never sends the old value back", async () => {
  const { invoke } = await show({ units: "cm" });
  const release = hold(invoke);
  const apply = screen.getByRole("button", { name: "Apply" });
  fireEvent.blur(typeInto("Belt height (cm)", "85"), { relatedTarget: field("Spacing (cm)") });
  typeInto("Spacing (cm)", "45");
  expect(apply).toBeDisabled();
  fireEvent.click(apply);
  expect(sent(invoke)).toEqual([{ belt_height: 850 }]);

  await release();
  expect(apply).toBeEnabled();
  expect(field("Spacing (cm)").value).toBe("45");
  await click(apply);
  expect(sent(invoke)).toEqual([{ belt_height: 850 }, { spacing: 450 }]);
  await release();
  expect(apply).toBeEnabled();
  expect(field("Belt height (cm)").value).toBe("85");
  expect(field("Spacing (cm)").value).toBe("45");
});

test("a field's change is sent once, and the other field's is not lost while it is on its way", async () => {
  const { invoke } = await show({ units: "cm" });
  const release = hold(invoke);
  const height = typeInto("Belt height (cm)", "85");
  fireEvent.keyDown(height, { key: "Enter" });
  fireEvent.blur(height);
  fireEvent.keyDown(typeInto("Spacing (cm)", "45"), { key: "Enter" });
  expect(sent(invoke)).toEqual([{ belt_height: 850 }, { spacing: 450 }]);

  await release();
  expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
  await release();
  expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled();
  expect(useApp.getState().settings).toMatchObject({ belt_height: 850, spacing: 450 });
});

test("a field put back to its stored value while its change is on its way is sent", async () => {
  const { invoke } = await show({ units: "cm" });
  const release = hold(invoke);
  fireEvent.keyDown(typeInto("Belt height (cm)", "85"), { key: "Enter" });
  fireEvent.keyDown(typeInto("Belt height (cm)", "80"), { key: "Enter" });
  expect(sent(invoke)).toEqual([{ belt_height: 850 }, { belt_height: 800 }]);
  await release();
  await release();
  expect(field("Belt height (cm)").value).toBe("80");
  expect(useApp.getState().settings?.belt_height).toBe(800);
});

test("what is typed while a change is on its way stays, and Apply sends it", async () => {
  const { invoke } = await show({ units: "cm" });
  const release = hold(invoke);
  const apply = screen.getByRole("button", { name: "Apply" });
  fireEvent.keyDown(typeInto("Belt height (cm)", "85"), { key: "Enter" });
  typeInto("Belt height (cm)", "90");
  await release();
  expect(field("Belt height (cm)").value).toBe("90");

  typeInto("Spacing (cm)", "45");
  await click(apply);
  expect(sent(invoke)).toEqual([{ belt_height: 850 }, { belt_height: 900, spacing: 450 }]);
  typeInto("Spacing (cm)", "50");
  await release();
  expect(field("Belt height (cm)").value).toBe("90");
  expect(field("Spacing (cm)").value).toBe("50");
  await click(apply);
  expect(sent(invoke).at(-1)).toEqual({ spacing: 500 });
});

test("a field put back to its stored value while Apply is on its way is sent", async () => {
  const { invoke } = await show({ units: "cm" });
  const release = hold(invoke);
  typeInto("Belt height (cm)", "85");
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  fireEvent.keyDown(typeInto("Belt height (cm)", "80"), { key: "Enter" });
  expect(sent(invoke)).toEqual([{ belt_height: 850 }, { belt_height: 800 }]);
  await release();
  await release();
  expect(field("Belt height (cm)").value).toBe("80");
  expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled();
});

test("after Escape while Apply is on its way the next Apply leaves that field out", async () => {
  const { invoke } = await show({ units: "cm" });
  const release = hold(invoke);
  const apply = screen.getByRole("button", { name: "Apply" });
  typeInto("Spacing (cm)", "45");
  fireEvent.click(apply);
  fireEvent.keyDown(field("Spacing (cm)"), { key: "Escape" });
  await release();
  expect(field("Spacing (cm)").value).toBe("45");

  typeInto("Belt height (cm)", "90");
  fireEvent.click(apply);
  expect(sent(invoke)).toEqual([{ spacing: 450 }, { belt_height: 900 }]);
  await release();
  expect(field("Belt height (cm)").value).toBe("90");
  expect(field("Spacing (cm)").value).toBe("45");
});

test("another unit takes away what was typed in the one before", async () => {
  const { invoke } = await show({ units: "cm" });
  typeInto("Belt height (cm)", "85");
  act(() => useApp.getState().patchSettings({ units: "mm" }));
  expect(field("Belt height (mm)").value).toBe("800");
  await click(screen.getByRole("button", { name: "Apply" }));
  expect(invoke).not.toHaveBeenCalled();
});

test("leaving a geometry field commits it, unless focus goes to Apply", async () => {
  const { invoke } = await show({ units: "cm" });
  const height = typeInto("Belt height (cm)", "85");
  fireEvent.blur(height, { relatedTarget: screen.getByRole("button", { name: "Apply" }) });
  expect(invoke).not.toHaveBeenCalled();
  await act(async () => fireEvent.blur(height, { relatedTarget: field("Spacing (cm)") }));
  expect(sent(invoke)).toEqual([{ belt_height: 850 }]);
});

test("inches are converted with the viewer's rounding", async () => {
  const { invoke } = await show({ units: "in" });
  await enter("Belt height (in)", "31.5");
  expect(sent(invoke)).toEqual([{ belt_height: 800.1 }]);
});

test("a height out of range is refused with its range in the display unit", async () => {
  const { invoke } = await show({ units: "cm" });
  expect((await enter("Belt height (cm)", "2")).value).toBe("80");
  typeInto("Belt height (cm)", "2");
  await click(screen.getByRole("button", { name: "Apply" }));
  expect(field("Belt height (cm)").value).toBe("80");
  expect(invoke).not.toHaveBeenCalled();
  expect(toasts()).toEqual(Array(2).fill(["belt height: 5 .. 1000 cm", "warn"]));
});

test("a rejected key toasts", async () => {
  const { invoke } = await show({ units: "cm" });
  const reply: SettingsReply = { settings: useApp.getState().settings!, rejected: ["belt_height"] };
  invoke.mockResolvedValueOnce(reply as never);
  const box = await enter("Belt height (cm)", "85");
  expect(toasts()).toEqual([["belt_height: value not accepted", "warn"]]);
  expect(box.value).toBe("80");
});

test("a tracking limit and a sample count that are not taken are told", async () => {
  const { invoke } = await show({ units: "cm", track_max: 50, avg_samples: 20 });
  for (const [label, key] of [["Wander limit (cm)", "track_max"], ["Samples", "avg_samples"]]) {
    invoke.mockResolvedValueOnce({ settings: useApp.getState().settings!, rejected: [key] } as never);
    await enter(label, "7");
    expect(toasts().at(-1)).toEqual([`${key}: value not accepted`, "warn"]);
  }
  expect(field("Wander limit (cm)").value).toBe("5");
  expect(field("Samples").value).toBe("20");
});

test("turning the daily reset off after typing a time sends only that", async () => {
  const { invoke } = await show({ daily_reset: "06:00" });
  const toggle = screen.getByRole("button", { name: "Daily total reset ON" });
  const time = typeInto("Daily total reset time", "07:30");
  fireEvent.blur(time, { relatedTarget: toggle });
  await click(toggle);
  fireEvent.blur(toggle);
  expect(sent(invoke)).toEqual([{ daily_reset: null }]);
});

test("a time typed is sent when the focus passes over the toggle", async () => {
  const { invoke } = await show({ daily_reset: "06:00" });
  const toggle = screen.getByRole("button", { name: "Daily total reset ON" });
  fireEvent.blur(typeInto("Daily total reset time", "07:30"), { relatedTarget: toggle });
  expect(sent(invoke)).toEqual([]);
  await act(async () => fireEvent.blur(toggle, { relatedTarget: field("Site name") }));
  expect(sent(invoke)).toEqual([{ daily_reset: "07:30" }]);
});

test("the speed controls take the page's label style", async () => {
  await show({ units: "m", time_base: "h", speed_mode: "manual" });
  const belt = card("Belt");
  for (const name of ["Speed source", "Time base"]) expect(belt.getByRole("group", { name })).toBeInTheDocument();
  for (const name of ["Belt speed (m/h)", "Density (t/m³)"]) expect(belt.getByLabelText(name)).toBeInTheDocument();
});

test("the belt card holds the speed controls", async () => {
  const { invoke } = await show({ speed_mode: "manual", time_base: "h" });
  await click(card("Belt").getByRole("button", { name: "BOARD" }));
  await click(card("Belt").getByRole("button", { name: "PER MIN" }));
  expect(sent(invoke)).toEqual([{ speed_mode: "board" }, { time_base: "min" }]);
});

test("the tracking limits are sent in mm, and one out of range puts the stored value back", async () => {
  const { invoke } = await show({ units: "cm", track_max: 50, track_wobble: 30 });
  // 1 to 5000 mm.
  for (const text of ["0.05", "500.1", "", "abc"]) {
    expect((await enter("Wander limit (cm)", text)).value).toBe("5");
  }
  expect(invoke).not.toHaveBeenCalled();
  await enter("Wander limit (cm)", "6");
  await enter("Wobble limit (cm)", "2.5");
  expect(sent(invoke)).toEqual([{ track_max: 60 }, { track_wobble: 25 }]);
});

test("a tracking limit that could not be saved puts the stored value back", async () => {
  const { invoke } = await show({ units: "m", track_max: 50 });
  invoke.mockRejectedValueOnce("the engine is gone");
  const box = await enter("Wander limit (m)", "0.07");
  await waitFor(() => expect(box.value).toBe("0.05"));
  expect(toasts()).toEqual([["the engine is gone", "bad"]]);
});

test("Set centre toasts the reply", async () => {
  const { invoke } = await show();
  invoke.mockResolvedValueOnce("load centre: nothing on the belt" as never);
  await click(card("Belt").getByRole("button", { name: "Set centre" }));
  expect(invoke).toHaveBeenCalledWith("set_centre");
  expect(toasts()).toEqual([["load centre: nothing on the belt", "ink"]]);
});

test("units, view, samples and the colour range write their keys", async () => {
  const { invoke } = await show({ units: "mm", raw_view: "raw", avg_samples: 20, range: [0, 800], range_auto: false });
  act(() => useApp.getState().setRange(0, 800));
  const units = screen.getByRole("combobox", { name: "Units" });
  expect(within(units).getAllByRole("option").map((o) => o.textContent)).toEqual(["mm", "cm", "m", "in", "ft"]);
  await click(screen.getByRole("button", { name: "AVG" }));
  await enter("Samples", "50");
  await enter("To", "500");
  await click(card("Display").getByRole("button", { name: "Auto OFF" }));
  await act(async () => fireEvent.change(units, { target: { value: "ft" } }));
  expect(sent(invoke)).toEqual([
    { raw_view: "avg" }, { avg_samples: 50 }, { range: [0, 500], range_auto: false }, { range_auto: true }, { units: "ft" },
  ]);
  expect((await enter("Samples", "1001")).value).toBe("50");
  expect(toasts()).toEqual([["samples: a whole number 1 .. 1000", "warn"]]);
});

test("the display card sets the time base too", async () => {
  const { invoke } = await show({ time_base: "min" });
  const base = within(card("Display").getByRole("group", { name: "Time base" }));
  expect(base.getAllByRole("button").map((b) => b.textContent)).toEqual(["per min", "per hour"]);
  invoke.mockReturnValueOnce(new Promise(() => {}));
  const hour = base.getByRole("button", { name: "per hour" });
  fireEvent.click(hour);
  fireEvent.click(hour);
  expect(sent(invoke)).toEqual([{ time_base: "h" }]);
  expect(hour).toBeDisabled();
});

test("a choice takes no second click until the app has answered", async () => {
  const { invoke } = await show({ theme: "dark", daily_reset: null });
  invoke.mockReturnValue(new Promise(() => {}));
  for (const name of ["Light", "Daily total reset OFF", "Open the data folder", "Set centre"]) {
    const button = screen.getByRole("button", { name });
    invoke.mockClear();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(button).toBeDisabled();
    expect(invoke).toHaveBeenCalledTimes(1);
  }
});

test("the connection card carries the controls of the sheet", async () => {
  const { invoke } = await show();
  await click(card("Connection").getByRole("button", { name: "Demo" }));
  expect(invoke).toHaveBeenCalledWith("source_connect", { kind: "demo" });
  expect(card("Connection").getByRole("button", { name: "Record" })).toBeInTheDocument();
});
