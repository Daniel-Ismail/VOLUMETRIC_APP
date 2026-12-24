import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { backend } from "../backend";
import type { AppInfo, Settings as SettingsRecord, SettingsReply } from "../backend/types";
import { followTheme } from "../lib/theme";
import { useApp } from "../state/store";
import { Settings } from "./Settings";
import { mockSettings } from "./testing";

const INFO: AppInfo = {
  version: "0.1.0",
  exe_dir: "D:\\MiningSentry",
  data_dir: "C:\\Users\\op\\AppData\\Local\\MiningSentry",
  exports_dir: "C:\\Users\\op\\AppData\\Local\\MiningSentry\\exports",
  fallback: true,
  log_path: "C:\\Users\\op\\AppData\\Local\\MiningSentry\\mining_sentry.log",
  webview2_version: null,
  engine_bundled: false,
  build: "0.1.0 release",
  store_ok: true,
  data_bytes: 0,
};

beforeEach(() => {
  useApp.setState({ settings: null, appInfo: null, toasts: [], theme: "dark" });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Types `text` into the field labelled `label`, without committing it. */
function typeInto(label: RegExp, text: string) {
  const box = screen.getByLabelText(label) as HTMLInputElement;
  fireEvent.change(box, { target: { value: text } });
  return box;
}

function toastTexts() {
  return useApp.getState().toasts.map((t) => t.text);
}

test("APPLY sends height and spacing in mm", async () => {
  useApp.getState().setSettings(await mockSettings({ units: "cm" }));
  const invoke = vi.spyOn(backend(), "invoke");
  render(<Settings />);

  typeInto(/^BELT HEIGHT/, "85");
  typeInto(/^SPACING/, "30");
  fireEvent.click(screen.getByRole("button", { name: "APPLY" }));

  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { belt_height: 850, spacing: 300 } });
});

test("ENTER in one field applies that key alone", async () => {
  useApp.getState().setSettings(await mockSettings({ units: "cm" }));
  const invoke = vi.spyOn(backend(), "invoke");
  render(<Settings />);

  fireEvent.keyDown(typeInto(/^SPACING/, "45"), { key: "Enter" });

  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { spacing: 450 } });
});

test("ENTER in one field leaves the other field's typed value for APPLY", async () => {
  let settings = await mockSettings({ units: "cm" });
  useApp.getState().setSettings(settings);
  const invoke = vi.spyOn(backend(), "invoke").mockImplementation(async (_cmd, args) => {
    settings = { ...settings, ...(args as { patch: Partial<SettingsRecord> }).patch };
    return { settings, rejected: [] } as never;
  });
  render(<Settings />);

  typeInto(/^BELT HEIGHT/, "85");
  fireEvent.keyDown(typeInto(/^SPACING/, "45"), { key: "Enter" });
  const apply = screen.getByRole("button", { name: "APPLY" });
  await waitFor(() => expect(apply).toBeEnabled());
  expect(useApp.getState().settings?.spacing).toBe(450);
  fireEvent.click(apply);

  expect(invoke).toHaveBeenLastCalledWith("settings_set", { patch: { belt_height: 850, spacing: 450 } });
});

test("leaving a geometry field commits it, unless focus goes to APPLY", async () => {
  useApp.getState().setSettings(await mockSettings({ units: "cm" }));
  const invoke = vi.spyOn(backend(), "invoke").mockImplementation(() => new Promise(() => {}));
  render(<Settings />);
  const apply = screen.getByRole("button", { name: "APPLY" });
  const spacing = screen.getByLabelText(/^SPACING/);

  fireEvent.blur(typeInto(/^BELT HEIGHT/, "85"), { relatedTarget: apply });
  expect(invoke).not.toHaveBeenCalled();

  fireEvent.blur(screen.getByLabelText(/^BELT HEIGHT/), { relatedTarget: spacing });
  expect(invoke.mock.calls).toEqual([["settings_set", { patch: { belt_height: 850 } }]]);
});

test("inches are converted with the viewer's rounding", async () => {
  useApp.getState().setSettings(await mockSettings({ units: "in" }));
  const invoke = vi.spyOn(backend(), "invoke");
  render(<Settings />);

  fireEvent.keyDown(typeInto(/^BELT HEIGHT/, "31.5"), { key: "Enter" });

  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { belt_height: 800.1 } });
});

test("a height out of range is refused with its range in the display unit", async () => {
  useApp.getState().setSettings(await mockSettings({ units: "cm" }));
  const invoke = vi.spyOn(backend(), "invoke");
  render(<Settings />);

  const box = typeInto(/^BELT HEIGHT/, "2");
  fireEvent.keyDown(box, { key: "Enter" });

  expect(invoke).not.toHaveBeenCalled();
  expect(box.value).toBe("80");
  expect(toastTexts()).toEqual(["belt height: 5 .. 1000 cm"]);
});

test("a rejected key toasts", async () => {
  const settings = await mockSettings({ units: "cm" });
  useApp.getState().setSettings(settings);
  const reply: SettingsReply = { settings, rejected: ["belt_height"] };
  vi.spyOn(backend(), "invoke").mockResolvedValue(reply);
  render(<Settings />);

  const box = typeInto(/^BELT HEIGHT/, "85");
  fireEvent.keyDown(box, { key: "Enter" });

  await waitFor(() => expect(toastTexts()).toEqual(["belt_height: value not accepted"]));
  expect(useApp.getState().toasts[0].tone).toBe("warn");
  await waitFor(() => expect(box.value).toBe("80"));
});

test("the theme choice updates the store and the file", async () => {
  useApp.getState().setSettings(await mockSettings({ theme: "dark" }));
  const invoke = vi.spyOn(backend(), "invoke");
  const stop = followTheme();
  try {
    render(<Settings />);
    expect(document.documentElement.dataset.theme).toBe("dark");

    fireEvent.click(screen.getByRole("button", { name: "light" }));

    expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { theme: "light" } });
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe("light"));
    expect(useApp.getState().settings?.theme).toBe("light");
    const file = await backend().invoke<SettingsRecord>("settings_get");
    expect(file.theme).toBe("light");
  } finally {
    stop();
    await act(() => backend().invoke("settings_set", { patch: { theme: "dark" } }));
  }
});

test("the units, time base and palette choices write their keys", async () => {
  useApp.getState().setSettings(await mockSettings({ units: "mm", time_base: "h", palette: "THERMAL" }));
  const invoke = vi.spyOn(backend(), "invoke").mockImplementation(() => new Promise(() => {}));
  render(<Settings />);

  const units = screen.getByRole("group", { name: "UNITS" });
  expect([...units.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["mm", "cm", "m", "in", "ft"]);
  fireEvent.click(screen.getByRole("button", { name: "ft" }));
  fireEvent.click(screen.getByRole("button", { name: "PER MIN" }));
  fireEvent.click(screen.getByRole("button", { name: "CLASSIC" }));

  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { units: "ft" } });
  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { time_base: "min" } });
  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { palette: "CLASSIC" } });
  // Each choice waits for its answer.
  expect(screen.getByRole("button", { name: "cm" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "PER HOUR" })).toBeDisabled();
});

test("the fallback note appears when appInfo.fallback is true", async () => {
  useApp.getState().setSettings(await mockSettings());
  useApp.setState({ appInfo: INFO });
  render(<Settings />);

  expect(
    screen.getByText(
      "The folder beside the program is not writable; data is kept in C:\\Users\\op\\AppData\\Local\\MiningSentry",
    ),
  ).toBeInTheDocument();
  expect(screen.getByText("WebView2 not found")).toBeInTheDocument();
  expect(screen.queryByText("engine bundled")).toBeNull();
});

test("no note, the WebView2 version and the bundled engine when the facts say so", async () => {
  useApp.getState().setSettings(await mockSettings());
  useApp.setState({ appInfo: { ...INFO, fallback: false, webview2_version: "131.0.2903.70", engine_bundled: true } });
  render(<Settings />);

  expect(screen.queryByText(/not writable/)).toBeNull();
  expect(screen.getByText("WebView2 131.0.2903.70")).toBeInTheDocument();
  expect(screen.getByText("engine bundled")).toBeInTheDocument();
});

test("the DATA card tells when the database could not be opened", async () => {
  useApp.getState().setSettings(await mockSettings());
  useApp.setState({ appInfo: { ...INFO, store_ok: false } });
  const { unmount } = render(<Settings />);
  expect(screen.getByText("database could not be opened · nothing is stored")).toBeInTheDocument();
  unmount();
  useApp.setState({ appInfo: INFO });
  render(<Settings />);
  expect(screen.queryByText(/database could not be opened/)).toBeNull();
});

test("the folders show a dash until the app's facts arrive", async () => {
  useApp.getState().setSettings(await mockSettings());
  render(<Settings />);

  expect(screen.getAllByText("—")).toHaveLength(6);
});

test("the OPEN buttons open their folder and wait for the answer", async () => {
  useApp.getState().setSettings(await mockSettings());
  useApp.setState({ appInfo: INFO });
  const invoke = vi.spyOn(backend(), "invoke").mockImplementation(() => new Promise(() => {}));
  render(<Settings />);

  const [data, exports] = screen.getAllByRole("button", { name: "OPEN FOLDER" });
  fireEvent.click(data);
  fireEvent.click(data);
  fireEvent.click(exports);
  fireEvent.click(screen.getByRole("button", { name: "OPEN" }));

  expect(invoke.mock.calls).toEqual([
    ["open_folder", { kind: "data" }],
    ["open_folder", { kind: "exports" }],
    ["open_folder", { kind: "log" }],
  ]);
  expect(data).toBeDisabled();
});

test("retention days out of range or not whole are refused", async () => {
  useApp.getState().setSettings(await mockSettings({ retention_days: 30 }));
  const invoke = vi.spyOn(backend(), "invoke");
  render(<Settings />);

  const box = typeInto(/^RETENTION/, "400");
  fireEvent.keyDown(box, { key: "Enter" });
  expect(toastTexts()).toEqual(["retention: 1 .. 365 days"]);
  expect(box.value).toBe("30");

  fireEvent.keyDown(typeInto(/^RETENTION/, "12.5"), { key: "Enter" });
  expect(toastTexts()).toEqual(["retention: 1 .. 365 days", "retention: 1 .. 365 days"]);
  expect(invoke).not.toHaveBeenCalled();

  fireEvent.keyDown(typeInto(/^RETENTION/, "90"), { key: "Enter" });
  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { retention_days: 90 } });
});

test("the tracking limits are sent in mm, and one out of range puts the stored value back", async () => {
  useApp.getState().setSettings(await mockSettings({ units: "cm", track_max: 50, track_wobble: 30 }));
  const invoke = vi.spyOn(backend(), "invoke").mockImplementation(() => new Promise(() => {}));
  render(<Settings />);
  expect(screen.getByRole("region", { name: "Belt tracking" })).toBeInTheDocument();

  // 1 to 5000 mm.
  for (const text of ["0.05", "500.1", "", "abc"]) {
    const box = typeInto(/^Wander limit/, text);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(box.value).toBe("5");
  }
  expect(invoke).not.toHaveBeenCalled();

  fireEvent.keyDown(typeInto(/^Wander limit/, "6"), { key: "Enter" });
  expect(invoke).toHaveBeenLastCalledWith("settings_set", { patch: { track_max: 60 } });
  fireEvent.keyDown(typeInto(/^Wobble limit/, "2.5"), { key: "Enter" });
  expect(invoke).toHaveBeenLastCalledWith("settings_set", { patch: { track_wobble: 25 } });
});

test("a tracking limit that could not be saved puts the stored value back", async () => {
  useApp.getState().setSettings(await mockSettings({ units: "m", track_max: 50 }));
  vi.spyOn(backend(), "invoke").mockRejectedValue("the engine is gone");
  render(<Settings />);
  const box = typeInto(/^Wander limit/, "0.07");
  fireEvent.keyDown(box, { key: "Enter" });
  await waitFor(() => expect(box.value).toBe("0.05"));
  expect(toastTexts()).toEqual(["the engine is gone"]);
});
