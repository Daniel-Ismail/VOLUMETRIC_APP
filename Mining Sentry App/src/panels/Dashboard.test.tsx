import { fireEvent, getDefaultNormalizer, render, screen, waitFor } from "@testing-library/react";
import { backend } from "../backend";
import { useApp } from "../state/store";
import { Dashboard } from "./Dashboard";
import { mockSettings } from "./testing";

/** Texts as written, space for space. */
const exact = { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) };

const TILES = ["FLOW NOW", "THIS HOUR", "TODAY", "TOTAL", "BELT SPEED", "DIRECTION", "LOAD CENTRE"];

beforeEach(async () => {
  useApp.setState({ toasts: [] });
  useApp.getState().setSettings(await mockSettings());
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("renders the seven tiles and switches the range", async () => {
  const invoke = vi.spyOn(backend(), "invoke");
  render(<Dashboard />);

  for (const name of TILES) expect(await screen.findByRole("group", { name })).toBeInTheDocument();
  expect(await screen.findByText("since midnight")).toBeInTheDocument();
  expect(invoke).toHaveBeenCalledWith("dashboard_data", { range: "day" });

  fireEvent.click(screen.getByRole("button", { name: "WEEK" }));

  expect(invoke).toHaveBeenCalledWith("dashboard_data", { range: "week" });
  await waitFor(() => expect(screen.getByText("VOLUME PER DAY  (L)", exact)).toBeInTheDocument());
});

test("SET CENTRE calls the command", async () => {
  const invoke = vi.spyOn(backend(), "invoke");
  render(<Dashboard />);
  await screen.findByRole("group", { name: "LOAD CENTRE" });

  fireEvent.click(screen.getByRole("button", { name: "SET CENTRE" }));

  expect(invoke).toHaveBeenCalledWith("set_centre");
  await waitFor(() => expect(screen.getByRole("button", { name: "SET CENTRE" })).toBeEnabled());
  expect(useApp.getState().toasts).toEqual([]);
});

test("SAVE CSV toasts the reply", async () => {
  const saved = "C:\\MiningSentry\\exports\\volume_log_20261213_101500.csv";
  const b = backend();
  const real = b.invoke.bind(b);
  vi.spyOn(b, "invoke").mockImplementation((cmd: string, args?: Record<string, unknown>) =>
    cmd === "export_volume_csv" ? Promise.resolve(saved as never) : real(cmd, args),
  );
  render(<Dashboard />);
  await screen.findByRole("group", { name: "TOTAL" });

  fireEvent.click(screen.getByRole("button", { name: "SAVE CSV" }));

  await waitFor(() =>
    expect(useApp.getState().toasts.map((t) => [t.text, t.tone])).toContainEqual([saved, "ok"]),
  );
});
