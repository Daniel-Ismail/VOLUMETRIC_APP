import { act, fireEvent, getDefaultNormalizer, render, screen, waitFor } from "@testing-library/react";
import { backend } from "../backend";
import { useApp } from "../state/store";
import { Export } from "./Export";
import { mockSettings } from "./testing";

/** Texts as written, space for space. */
const exact = { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) };

/** The button whose label is `text`, space for space. */
function button(text: string): HTMLElement {
  return screen.getByText(text, exact).closest("button")!;
}

const toasts = () => useApp.getState().toasts.map((t) => [t.text, t.tone]);

beforeEach(async () => {
  useApp.setState({ toasts: [] });
  useApp.getState().setSettings(await mockSettings());
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Answers `cmd` with `reply` once the returned release is called; every other command as the mock. */
function answer(cmd: string, reply: unknown, fails = false) {
  const b = backend();
  const real = b.invoke.bind(b);
  let release = () => {};
  const invoke = vi.spyOn(b, "invoke").mockImplementation((name: string, args?: Record<string, unknown>) =>
    name === cmd
      ? new Promise<never>((resolve, reject) => {
          release = () => (fails ? reject(reply) : resolve(reply as never));
        })
      : real(name, args),
  );
  return { invoke, release: () => release() };
}

/** True when `a` comes before `b` in the document. */
function before(a: Element, b: Element): boolean {
  return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

test("shows the period lines and switches periods", async () => {
  const invoke = vi.spyOn(backend(), "invoke");
  render(<Export />);

  expect(await screen.findByText(/^SINCE RESET {2}· {2}/, exact)).toBeInTheDocument();
  expect(invoke).toHaveBeenCalledWith("export_data", { period: "reset" });
  for (const [title, desc] of [
    ["SINCE RESET", "since RESET TOTAL"],
    ["LAST HOUR", "the last 60 minutes"],
    ["TODAY", "since midnight"],
    ["LAST 24 H", "the last 24 hours"],
    ["ALL LOGGED", "the whole volume log"],
  ])
    expect(screen.getByRole("button", { name: `${title} ${desc}` })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: /^TODAY / }));

  expect(invoke).toHaveBeenCalledWith("export_data", { period: "today" });
  expect(screen.getByRole("button", { name: /^TODAY / })).toHaveAttribute("aria-pressed", "true");
  const line1 = await screen.findByText(/^TODAY {2}· {2}\d{4}-\d\d-\d\d \d\d:\d\d {2}→ {2}\d\d:\d\d {2}· {2}/, exact);
  const label = screen.getByTestId("export-label");
  const line2 = screen.getByText(/ {2}· {2}tracking OK$/, exact);
  expect(label).toHaveTextContent("since midnight");
  expect(before(label, line1)).toBe(true);
  expect(before(line1, line2)).toBe(true);
});

test("CSV toasts the written files", async () => {
  const files = [
    "C:\\MiningSentry\\exports\\mining_sentry_since_reset_20261213_101500_Summary.csv",
    "C:\\MiningSentry\\exports\\mining_sentry_since_reset_20261213_101500_Minutes.csv",
  ];
  const { invoke, release } = answer("export_csv", files);
  render(<Export />);
  await screen.findByText(/^SINCE RESET {2}· {2}/, exact);
  expect(screen.getByText("writes Summary, Minutes, Hours, Days and Settings as CSV files")).toBeInTheDocument();
  const button = screen.getByRole("button", { name: "CSV" });

  fireEvent.click(button);
  fireEvent.click(button);

  expect(button).toBeDisabled();
  expect(invoke.mock.calls.filter(([cmd]) => cmd === "export_csv")).toEqual([["export_csv", { period: "reset" }]]);
  await act(async () => release());
  expect(button).toBeEnabled();
  expect(toasts()).toEqual([
    ["mining_sentry_since_reset_20261213_101500_Summary.csv, mining_sentry_since_reset_20261213_101500_Minutes.csv", "ok"],
  ]);
});

test("CSV toasts why it could not write", async () => {
  const { release } = answer("export_csv", "could not save: access denied", true);
  render(<Export />);
  await screen.findByText(/^SINCE RESET {2}· {2}/, exact);

  fireEvent.click(screen.getByRole("button", { name: "CSV" }));
  await act(async () => release());

  expect(toasts()).toEqual([["could not save: access denied", "bad"]]);
});

test("RECORD starts a recording and STOP ends it", async () => {
  render(<Export />);
  await screen.findByText(/^SINCE RESET {2}· {2}/, exact);
  expect(screen.getByTestId("export-recording")).toHaveTextContent("off");

  fireEvent.click(button("●  RECORD"));

  const stop = (await screen.findByText("■  STOP RECORDING", exact)).closest("button")!;
  expect(screen.getByTestId("export-recording").textContent).toMatch(/^● {2}\S+ {2}· {2}[\d,]+ frames {2}· /);
  expect(toasts()).toHaveLength(1);
  expect(toasts()[0][1]).toBe("ok");

  fireEvent.click(stop);

  expect(await screen.findByText("●  RECORD", exact)).toBeInTheDocument();
  await waitFor(() => expect(screen.getByTestId("export-recording")).toHaveTextContent("off"));
  expect(toasts()[1]).toEqual(["recording saved  ·  tof_rec.csv  +  tof_rec_kpi.csv", "ok"]);
});

test("OPEN FOLDER opens the export folder without a toast", async () => {
  const { invoke, release } = answer("open_folder", "C:\\MiningSentry\\exports");
  render(<Export />);
  await screen.findByText(/^SINCE RESET {2}· {2}/, exact);
  expect(screen.getByText("C:\\MiningSentry\\exports", exact)).toBeInTheDocument();
  expect(screen.getByText("Reports and workbooks are not part of this version")).toBeInTheDocument();
  const button = screen.getByRole("button", { name: "OPEN FOLDER" });

  fireEvent.click(button);

  expect(button).toBeDisabled();
  expect(invoke).toHaveBeenCalledWith("open_folder", { kind: "exports" });
  await act(async () => release());
  expect(button).toBeEnabled();
  expect(toasts()).toEqual([]);
});
