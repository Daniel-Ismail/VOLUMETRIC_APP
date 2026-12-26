import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { backend } from "../../backend";
import { useApp } from "../../state/store";
import { DataCard } from "./DataCard";

const SETTINGS = {
  button: "Import settings and tare…",
  cmd: "import_viewer_settings",
  path: "D:\\viewer\\mining_sentry.json",
  pick: { extensions: ["json"], filterName: "Viewer settings (mining_sentry.json)" },
};
const HISTORY = {
  button: "Import volume history…",
  cmd: "import_viewer_history",
  path: "D:\\viewer\\mining_sentry_volume.csv",
  pick: { extensions: ["csv"], filterName: "Viewer volume history (mining_sentry_volume.csv)" },
};

beforeEach(() => {
  useApp.setState({ settings: null, appInfo: null, toasts: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
});

const toasts = () => useApp.getState().toasts.map((t) => [t.text, t.tone]);

/** Shows the card with the backend's dialog and commands watched. */
function show() {
  render(<DataCard />);
  const section = within(screen.getByRole("region", { name: "From the Python viewer" }));
  return {
    pick: vi.spyOn(backend(), "pickFile"),
    invoke: vi.spyOn(backend(), "invoke"),
    click: (name: string) => act(async () => void fireEvent.click(section.getByRole("button", { name }))),
  };
}

test.each([SETTINGS, HISTORY])("$button sends the picked file and toasts the reply", async ({ button, cmd, path, pick: opts }) => {
  const { pick, invoke, click } = show();
  pick.mockResolvedValue(path);
  invoke.mockResolvedValueOnce("the reply");
  await click(button);
  expect(pick).toHaveBeenCalledWith(expect.objectContaining(opts));
  expect(invoke.mock.calls).toEqual([[cmd, { path }]]);
  expect(toasts()).toEqual([["the reply", "ok"]]);
  invoke.mockRejectedValueOnce("other.json: not a settings file");
  await click(button);
  expect(toasts()[1]).toEqual(["other.json: not a settings file", "bad"]);
});

test.each([SETTINGS, HISTORY])("$button does nothing when the dialog is cancelled", async ({ button }) => {
  const { pick, invoke, click } = show();
  pick.mockResolvedValue(null);
  await click(button);
  expect(pick).toHaveBeenCalledTimes(1);
  expect(invoke).not.toHaveBeenCalled();
  expect(toasts()).toEqual([]);
});

test("a dialog that fails is told", async () => {
  const { pick, click } = show();
  pick.mockRejectedValue("no dialog");
  await click(SETTINGS.button);
  expect(toasts()).toEqual([["no dialog", "bad"]]);
});

test("an import takes no second click until it is done", async () => {
  const { pick, click } = show();
  pick.mockReturnValue(new Promise(() => {}));
  await click(HISTORY.button);
  expect(screen.getByRole("button", { name: HISTORY.button })).toBeDisabled();
  await click(HISTORY.button);
  expect(pick).toHaveBeenCalledTimes(1);
});
