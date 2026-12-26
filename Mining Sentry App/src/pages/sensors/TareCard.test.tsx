import { act, fireEvent, getDefaultNormalizer, render, screen, waitFor } from "@testing-library/react";
import { backend } from "../../backend";
import { fixtureSnapshot, mockSettings } from "../../panels/testing";
import { useApp } from "../../state/store";
import { TareCard } from "./TareCard";

const exact = { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) };

beforeEach(async () => {
  localStorage.clear();
  useApp.setState({ snapshot: fixtureSnapshot(), maximised: {}, sheet: null, dialog: null, toasts: [] });
  useApp.getState().setSettings(await mockSettings({ tare_duration: [5, "s"] }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("SECONDS to FRAMES converts the duration", async () => {
  const invoke = vi.spyOn(backend(), "invoke");
  render(<TareCard />);
  expect(screen.getByRole("button", { name: "SECONDS" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "SECONDS" }));
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "FRAMES" }));
  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { tare_duration: [75, "f"] } });
  expect(await screen.findByDisplayValue("75")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "FRAMES" })).toHaveAttribute("aria-pressed", "true");
});

test("SECONDS / FRAMES takes no second click until the settings are back", () => {
  const invoke = vi.spyOn(backend(), "invoke").mockReturnValue(new Promise(() => {}));
  render(<TareCard />);
  const button = screen.getByRole("button", { name: "FRAMES" });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(button).toBeDisabled();
});

test("Take tare calls the command and shows the reply in the log", async () => {
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue("> TARE TEST 5 s · keep the belt EMPTY");
  render(<TareCard />);
  fireEvent.click(screen.getByRole("button", { name: "Take tare" }));
  expect(invoke).toHaveBeenCalledWith("tare_start", { mode: "s", value: 5 });
  await waitFor(() =>
    expect(screen.getByRole("log").textContent).toMatch(/^\d\d:\d\d:\d\d {2}> TARE TEST 5 s · keep the belt EMPTY$/m),
  );
});

test("a duration typed and not yet back from the engine is the one the test runs with", () => {
  const invoke = vi.spyOn(backend(), "invoke").mockReturnValue(new Promise(() => {}));
  render(<TareCard />);
  const box = screen.getByLabelText("tare duration");
  fireEvent.change(box, { target: { value: "8" } });
  fireEvent.blur(box);
  fireEvent.click(screen.getByRole("button", { name: "Take tare" }));
  expect(invoke).toHaveBeenLastCalledWith("tare_start", { mode: "s", value: 8 });
});

test("a running test shows its progress and can be cancelled", () => {
  const snap = fixtureSnapshot();
  snap.tare.test = { progress: 0.48, text: "2.4 / 5 s", running_means_in_arrays: true };
  snap.tare.log = ["[############............] 2.4 / 5 s"];
  useApp.setState({ snapshot: snap });
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue("tare test cancelled · nothing changed");
  render(<TareCard />);
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "48");
  expect(screen.getByText("2.4 / 5 s")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Take tare" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(invoke).toHaveBeenCalledWith("tare_cancel");
});

test("Clear asks first; Undo and the toggle go straight to the engine", async () => {
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue("nothing to undo");
  render(<TareCard />);
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(invoke).not.toHaveBeenCalled();
  const dialog = useApp.getState().dialog!;
  expect(dialog).toMatchObject({
    title: "Clear the tare",
    text: "Every sensor's tare is removed; heights are counted from the belt height.",
    action: "Clear tare",
    tone: "bad",
  });
  await act(async () => void (await dialog.onConfirm()));
  expect(invoke).toHaveBeenLastCalledWith("tare_clear");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Undo" })));
  expect(invoke).toHaveBeenLastCalledWith("tare_undo");
  await act(async () => fireEvent.click(screen.getByText("TARE  ON", exact)));
  expect(invoke).toHaveBeenLastCalledWith("tare_toggle", { on: false });
});

test("the card has a line per sensor and the last five lines of the log; All lines opens the rest", () => {
  const snap = fixtureSnapshot();
  const log = Array.from({ length: 8 }, (_, i) => `10:00:0${i}  line ${i}`);
  snap.tare = { ...snap.tare, log };
  useApp.setState({ snapshot: snap });
  render(<TareCard />);
  expect(screen.getAllByRole("listitem").map((l) => l.textContent)).toEqual([
    "S1 · TARE 8×8 · not set", "S2 · TARE 8×8 · not set", "S3 · TARE 8×8 · not set",
  ]);
  expect(screen.getByRole("log").textContent).toBe(log.slice(3).join("\n"));
  fireEvent.click(screen.getByRole("button", { name: "All lines" }));
  expect(useApp.getState().sheet).toBe("tare-log");
});

test("All sensors opens every sensor's tare side by side", () => {
  render(<TareCard />);
  fireEvent.click(screen.getByRole("button", { name: "All sensors" }));
  expect(useApp.getState().sheet).toBe("tare-all");
});
