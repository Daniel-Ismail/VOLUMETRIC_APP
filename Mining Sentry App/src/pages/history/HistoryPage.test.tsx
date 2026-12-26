import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { backend } from "../../backend";
import type { DashboardData } from "../../backend/types";
import { mockSettings } from "../../panels/testing";
import { Dialog } from "../../shell/Dialog";
import { useApp } from "../../state/store";
import { HistoryPage } from "./HistoryPage";

const FIGURES = ["Flow now", "This hour", "Today", "Total", "Belt speed", "Direction", "Load centre"];
const CARDS = ["VOLUME PER HOUR (L)", "Key figures", "Trends", "Belt tracking", "Status"];

beforeEach(async () => {
  localStorage.clear();
  useApp.setState({ toasts: [], dialog: null, maximised: {}, historyRange: "day" });
  useApp.getState().setSettings(await mockSettings());
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const toasts = () => useApp.getState().toasts.map((t) => [t.text, t.tone]);
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const asked = (invoke: { mock: { calls: unknown[][] } }, cmd: string) => invoke.mock.calls.filter(([c]) => c === cmd);

/** Answers `cmd` as `reply` says; every other command as the mock. */
function answer(cmd: string, reply: (args?: Record<string, unknown>) => Promise<unknown>) {
  const b = backend();
  const real = b.invoke.bind(b);
  return vi
    .spyOn(b, "invoke")
    .mockImplementation((name, args) => (name === cmd ? reply(args) : real(name, args)) as Promise<never>);
}

test("history shows the dashboard figures and switches the range", async () => {
  // Held as they are: the belt of the mock moves on between two answers.
  const data = await backend().invoke<DashboardData>("dashboard_data", { range: "day" });
  const week = await backend().invoke<DashboardData>("dashboard_data", { range: "week" });
  const invoke = answer("dashboard_data", async (args) => (args?.range === "week" ? week : data));
  render(<HistoryPage />);
  await screen.findByRole("region", { name: "VOLUME PER HOUR (L)" });
  expect(invoke).toHaveBeenCalledWith("dashboard_data", { range: "day" });

  const cards = within(screen.getByRole("region", { name: "Key figures" }));
  expect(cards.getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual(FIGURES);
  data.tiles.forEach((tile, i) => {
    const figure = within(screen.getByRole("group", { name: FIGURES[i] }));
    expect(figure.getByText(tile.value)).toBeInTheDocument();
    if (tile.unit) expect(figure.getByText(tile.unit)).toBeInTheDocument();
  });
  expect(screen.getByText("since midnight")).toBeInTheDocument();
  expect(screen.getByText(/^last 24 hours\s+·\s+bars: L per hour/)).toBeInTheDocument();
  for (const name of ["FLOW trend", "LOAD CENTRE trend", "MEASURED BELT SPEED trend", "BELT TRACKING gauge", "VOLUME chart"]) {
    expect(screen.getByRole("img", { name })).toBeInTheDocument();
  }
  const status = within(screen.getByRole("region", { name: "Status" }));
  expect(status.getByText(/^LIVE\s+·\s+counting$/)).toHaveClass("text-ok");
  expect(status.getAllByRole("term").map((t) => t.textContent)).toEqual([
    "Belt speed", "Direction", "Density", "Load centre", "Limits", "Total", "Log",
  ]);

  press("Week");
  expect(invoke).toHaveBeenCalledWith("dashboard_data", { range: "week" });
  expect(await screen.findByRole("region", { name: "VOLUME PER DAY (L)" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Week" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "Day" })).toHaveAttribute("aria-pressed", "false");
});

test("the range stays when the page is left", async () => {
  const { unmount } = render(<HistoryPage />);
  press("Month");
  expect(useApp.getState().historyRange).toBe("month");
  unmount();
  render(<HistoryPage />);
  expect(screen.getByRole("button", { name: "Month" })).toHaveAttribute("aria-pressed", "true");
  expect(await screen.findByText(/^last 31 days\s+·\s+bars/)).toBeInTheDocument();
});

test("an answer for the range before is ignored", async () => {
  const day = await backend().invoke<DashboardData>("dashboard_data", { range: "day" });
  let late = () => {};
  const b = backend();
  const real = b.invoke.bind(b);
  vi.spyOn(b, "invoke").mockImplementation((name, args) =>
    name === "dashboard_data" && args?.range === "day"
      ? new Promise<never>((resolve) => (late = () => resolve(day as never)))
      : real(name, args),
  );
  render(<HistoryPage />);
  press("Week");
  await screen.findByRole("region", { name: "VOLUME PER DAY (L)" });
  await act(async () => late());
  expect(screen.getByRole("region", { name: "VOLUME PER DAY (L)" })).toBeInTheDocument();
});

test("Reset total asks first", async () => {
  render(
    <>
      <HistoryPage />
      <Dialog />
    </>,
  );
  await screen.findByText("since midnight");
  const invoke = vi.spyOn(backend(), "invoke");
  press("Reset total");
  const dialog = screen.getByRole("alertdialog", { name: "Reset the total" });
  expect(dialog).toHaveTextContent("The counted total starts again from zero.");
  expect(asked(invoke, "reset_total")).toHaveLength(0);
  fireEvent.click(within(dialog).getByRole("button", { name: "Reset total" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(asked(invoke, "reset_total")).toHaveLength(1);
});

test("Set centre toasts the reply and takes no second click before it", async () => {
  let release = () => {};
  const text = "load centre: nothing on the belt";
  const invoke = answer("set_centre", () => new Promise((resolve) => (release = () => resolve(text))));
  render(<HistoryPage />);
  await screen.findByText("since midnight");
  press("Set centre");
  press("Set centre");
  expect(screen.getByRole("button", { name: "Set centre" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Export volume CSV" })).toBeEnabled();
  expect(asked(invoke, "set_centre")).toHaveLength(1);
  await act(async () => release());
  expect(screen.getByRole("button", { name: "Set centre" })).toBeEnabled();
  expect(toasts()).toEqual([[text, "ink"]]);
});

test("Export volume CSV toasts the path, or why it could not", async () => {
  const path = "C:\\MiningSentry\\exports\\volume_log_20261213_101500.csv";
  const replies = [Promise.resolve(path), Promise.reject("could not save: access denied")];
  replies[1].catch(() => {});
  answer("export_volume_csv", () => replies.shift()!);
  render(<HistoryPage />);
  await screen.findByText("since midnight");
  press("Export volume CSV");
  await waitFor(() => expect(toasts()).toEqual([[path, "ok"]]));
  await waitFor(() => expect(screen.getByRole("button", { name: "Export volume CSV" })).toBeEnabled());
  press("Export volume CSV");
  await waitFor(() => expect(toasts()[1]).toEqual(["could not save: access denied", "bad"]));
});

test("the figures are read once a second while the page is open", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const invoke = vi.spyOn(backend(), "invoke");
  const { unmount } = render(<HistoryPage />);
  await screen.findByText("since midnight");
  expect(asked(invoke, "dashboard_data")).toHaveLength(1);
  for (let i = 0; i < 3; i++) await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(asked(invoke, "dashboard_data")).toHaveLength(4);
  unmount();
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(asked(invoke, "dashboard_data")).toHaveLength(4);
});

test("a maximised card hides the others; nothing can be closed", async () => {
  render(<HistoryPage />);
  await screen.findByRole("region", { name: CARDS[0] });
  const cards = CARDS.map((name) => screen.getByRole("region", { name }));
  expect(screen.queryByRole("button", { name: /close/i })).toBeNull();
  press("Maximise Trends");
  expect(useApp.getState().maximised.history).toBe("trends");
  expect(cards.map((c) => c.classList.contains("hidden"))).toEqual([true, true, false, true, true]);
  press("Restore");
  expect(cards.every((c) => !c.classList.contains("hidden"))).toBe(true);
});

test("Open in a window opens the page's window, or toasts why it could not", async () => {
  const replies = [Promise.resolve(null), Promise.reject("could not open the window")];
  replies[1].catch(() => {});
  const invoke = answer("open_page_window", () => replies.shift()!);
  render(<HistoryPage />);
  await screen.findByText("since midnight");
  press("Open in a window");
  expect(asked(invoke, "open_page_window")).toEqual([["open_page_window", { page: "history" }]]);
  await waitFor(() => expect(screen.getByRole("button", { name: "Open in a window" })).toBeEnabled());
  expect(toasts()).toEqual([]);
  press("Open in a window");
  await waitFor(() => expect(toasts()).toEqual([["could not open the window", "bad"]]));
});
