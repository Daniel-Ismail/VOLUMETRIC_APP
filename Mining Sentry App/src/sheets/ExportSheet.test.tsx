import { act, fireEvent, getDefaultNormalizer, render, screen, waitFor, within } from "@testing-library/react";
import { backend } from "../backend";
import { decodeSnapshot } from "../backend/decode";
import { mockBackend } from "../backend/mock";
import type { ExportData } from "../backend/types";
import { fixtureSnapshot, mockSettings } from "../panels/testing";
import { useApp } from "../state/store";
import { ExportSheet } from "./ExportSheet";

/** Texts as written, space for space. */
const exact = { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) };

const button = (name: string) => screen.getByRole("button", { name });

const toasts = () => useApp.getState().toasts.map((t) => [t.text, t.tone]);

beforeEach(async () => {
  useApp.setState({ snapshot: { ...fixtureSnapshot(), recording: false }, sheet: "export", toasts: [], exportPeriod: "reset", lastExport: null, exportError: null, exportRunning: false });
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
  render(<ExportSheet />);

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

test("the period stays chosen when the sheet closes", async () => {
  render(<ExportSheet />);
  fireEvent.click(screen.getByRole("button", { name: /^TODAY / }));
  act(() => useApp.getState().closeSheet());
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => useApp.getState().openSheet("export"));
  expect(screen.getByRole("button", { name: /^TODAY / })).toHaveAttribute("aria-pressed", "true");
  expect(await screen.findByText(/^TODAY {2}· {2}/, exact)).toBeInTheDocument();
});

const NAMES = {
  report: ["report_since_reset_20261213_101500.pdf", "report_since_reset_20261213_101500.png"],
  workbook: "workbook_since_reset_20261213_101500.xlsx",
  csv: ["Summary", "Minutes", "Hours", "Days", "Settings"].map(
    (sheet) => `mining_sentry_since_reset_20261213_101500_${sheet}.csv`,
  ),
};
const inFolder = (name: string) => `C:\\MiningSentry\\exports\\${name}`;

/** The lines of the LAST EXPORT fact. */
const lastExport = () => Array.from(screen.getByTestId("export-last").children, (line) => line.textContent);

test("the actions stand in their order, the report first", async () => {
  render(<ExportSheet />);
  await screen.findByText(/^SINCE RESET {2}· {2}/, exact);
  const row = button("Export CSV").parentElement!;
  expect(within(row).getAllByRole("button").map((b) => b.textContent)).toEqual([
    "Report · PDF + PNG", "Workbook · XLSX", "Export CSV", "Record", "Open folder",
  ]);
  expect(screen.getByText("Export CSV writes Summary, Minutes, Hours, Days and Settings, each to a file of its own")).toBeInTheDocument();
  expect(screen.getByRole("dialog", { name: "Export" })).toHaveStyle({ width: "672px" });
  expect(screen.queryByText("NOTE")).toBeNull();
  expect(screen.getByTestId("export-last")).toHaveTextContent(/^—$/);
});

test.each([
  ["Report · PDF + PNG", "export_report", NAMES.report.map(inFolder), NAMES.report],
  ["Workbook · XLSX", "export_workbook", inFolder(NAMES.workbook), [NAMES.workbook]],
  ["Export CSV", "export_csv", NAMES.csv.map(inFolder), NAMES.csv],
])("%s writes the period and names its files", async (name, cmd, reply, names) => {
  useApp.setState({ exportPeriod: "today" });
  const { invoke, release } = answer(cmd, reply);
  render(<ExportSheet />);
  await screen.findByText(/^TODAY {2}· {2}/, exact);
  const b = button(name);

  fireEvent.click(b);
  fireEvent.click(b);

  expect(b).toBeDisabled();
  expect(invoke.mock.calls.filter(([c]) => c === cmd)).toEqual([[cmd, { period: "today" }]]);
  await act(async () => release());
  expect(b).toBeEnabled();
  expect(lastExport()).toEqual(names);
  // The sheet tells it; no toast says it again.
  expect(toasts()).toEqual([]);
});

test.each([
  ["Report · PDF + PNG", "export_report", "report failed: could not save: access denied"],
  ["Workbook · XLSX", "export_workbook", "workbook failed: could not save: access denied"],
  ["Export CSV", "export_csv", "export failed: could not save: access denied"],
])("%s tells why it failed until the next export", async (name, cmd, text) => {
  useApp.setState({ lastExport: ["earlier.csv"] });
  const { release } = answer(cmd, "could not save: access denied", true);
  render(<ExportSheet />);
  await screen.findByText(/^SINCE RESET {2}· {2}/, exact);

  fireEvent.click(button(name));
  await act(async () => release());

  expect(screen.getByRole("alert")).toHaveTextContent(text);
  expect(screen.getByRole("alert")).toHaveClass("text-bad");
  expect(lastExport()).toEqual(["earlier.csv"]);
  expect(toasts()).toEqual([]);

  fireEvent.click(button(name));
  expect(screen.queryByRole("alert")).toBeNull();
  await act(async () => release());
});

const EXPORT_BUTTONS = ["Report · PDF + PNG", "Workbook · XLSX", "Export CSV"];

test("one export runs at a time, the sheet closed and opened again included", async () => {
  const { invoke, release } = answer("export_report", NAMES.report.map(inFolder));
  render(<ExportSheet />);
  await screen.findByText(/^SINCE RESET {2}· {2}/, exact);
  const exportsAsked = () => invoke.mock.calls.map(([cmd]) => cmd).filter((cmd) => /^export_(report|workbook|csv)$/.test(cmd));

  // In one go, before the buttons are drawn disabled.
  act(() => EXPORT_BUTTONS.forEach((name) => button(name).click()));
  expect(exportsAsked()).toEqual(["export_report"]);
  for (const name of EXPORT_BUTTONS) expect(button(name)).toBeDisabled();
  expect(button("Open folder")).toBeEnabled();

  act(() => useApp.getState().closeSheet());
  act(() => useApp.getState().openSheet("export"));
  for (const name of EXPORT_BUTTONS) {
    expect(button(name)).toBeDisabled();
    fireEvent.click(button(name));
  }
  expect(exportsAsked()).toEqual(["export_report"]);

  await act(async () => release());
  for (const name of EXPORT_BUTTONS) expect(button(name)).toBeEnabled();
  expect(lastExport()).toEqual(NAMES.report);
  expect(toasts()).toEqual([]);
});

test("a failure stays until another export starts", async () => {
  const { release } = answer("export_workbook", "the engine did not answer", true);
  render(<ExportSheet />);
  await screen.findByText(/^SINCE RESET {2}· {2}/, exact);
  fireEvent.click(button("Workbook · XLSX"));
  await act(async () => release());
  // A period change and the opening of the folder are no exports.
  fireEvent.click(screen.getByRole("button", { name: /^TODAY / }));
  await screen.findByText(/^TODAY {2}· {2}/, exact);
  expect(screen.getByRole("alert")).toHaveTextContent("workbook failed: the engine did not answer");

  fireEvent.click(button("Report · PDF + PNG"));
  expect(screen.queryByRole("alert")).toBeNull();
  await waitFor(() => expect(lastExport()).toHaveLength(2));
});

test.each([[[]], [""], [null]])("an export that names no file (%j) shows and toasts none", async (reply) => {
  useApp.setState({ lastExport: ["earlier.csv"] });
  const { release } = answer("export_csv", reply);
  render(<ExportSheet />);
  await screen.findByText(/^SINCE RESET {2}· {2}/, exact);
  fireEvent.click(button("Export CSV"));
  await act(async () => release());
  expect(lastExport()).toEqual(["—"]);
  expect(screen.queryByRole("alert")).toBeNull();

  fireEvent.click(button("Export CSV"));
  act(() => useApp.getState().closeSheet());
  await act(async () => release());
  expect(toasts()).toEqual([]);
});

test.each([
  [false, NAMES.report.map(inFolder), [NAMES.report.join(", "), "ok"]],
  [true, "disk full", ["report failed: disk full", "bad"]],
])("an export that ends after the sheet has closed is toasted (failed: %s)", async (fails, reply, toast) => {
  const { release } = answer("export_report", reply, fails);
  render(<ExportSheet />);
  await screen.findByText(/^SINCE RESET {2}· {2}/, exact);

  fireEvent.click(button("Report · PDF + PNG"));
  act(() => useApp.getState().closeSheet());
  await act(async () => release());

  expect(toasts()).toEqual([toast]);
  expect(useApp.getState()).toMatchObject({ lastExport: null, exportError: null });
});

test("Record and Stop follow the snapshot and wait for their replies", async () => {
  // A mock of its own, so a failure half way leaves no recording running in the shared one.
  const mock = mockBackend();
  try {
    const held = new Map<string, () => void>();
    const invoke = vi.spyOn(backend(), "invoke").mockImplementation((name: string, args?: Record<string, unknown>) =>
      name === "recording_start" || name === "recording_stop"
        ? new Promise<never>((resolve, reject) =>
            held.set(name, () => void mock.invoke<never>(name, args).then(resolve, reject)),
          )
        : mock.invoke(name, args),
    );
    /** Puts the mock's next snapshot in the store once it shows `recording`. */
    const follow = (recording: boolean) =>
      waitFor(async () => {
        const snap = decodeSnapshot((await mock.snapshot(0))!)!;
        expect(snap.recording).toBe(recording);
        act(() => useApp.setState({ snapshot: snap }));
      });
    await follow(false);
    render(<ExportSheet />);
    await screen.findByText(/^SINCE RESET {2}· {2}/, exact);
    expect(screen.getByTestId("export-recording")).toHaveTextContent("off");
    const calls = (cmd: string) => invoke.mock.calls.filter(([name]) => name === cmd).length;

    const record = button("Record");
    fireEvent.click(record);
    fireEvent.click(record);
    expect(record).toBeDisabled();
    expect(calls("recording_start")).toBe(1);
    await act(async () => held.get("recording_start")!());
    expect(record).toBeEnabled();
    expect(toasts()).toEqual([["C:\\MiningSentry\\data\\recordings\\tof_rec.csv", "ok"]]);
    await waitFor(() =>
      expect(screen.getByTestId("export-recording").textContent).toMatch(/^● {2}\S+ {2}· {2}[\d,]+ frames {2}· /),
    );
    // The button changes with the snapshot, not with the polled figures.
    expect(button("Record")).toBeInTheDocument();
    await follow(true);

    const stop = button("Stop");
    fireEvent.click(stop);
    fireEvent.click(stop);
    expect(stop).toBeDisabled();
    expect(calls("recording_stop")).toBe(1);
    await act(async () => held.get("recording_stop")!());
    expect(stop).toBeEnabled();
    expect(toasts()[1]).toEqual(["recording saved  ·  tof_rec.csv  +  tof_rec_kpi.csv", "ok"]);
    await follow(false);
    expect(button("Record")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("export-recording")).toHaveTextContent("off"));
  } finally {
    mock.dispose();
  }
});

test("Stop is sent when the snapshot shows a recording the figures do not show yet", async () => {
  const { invoke, release } = answer("recording_stop", "recording saved  ·  a_frames.csv  +  a_kpi.csv");
  render(<ExportSheet />);
  await screen.findByText(/^SINCE RESET {2}· {2}/, exact);
  expect(screen.getByTestId("export-recording")).toHaveTextContent("off");

  // Started elsewhere (CONNECTION, the title bar): the snapshot knows before the next poll.
  act(() => useApp.setState({ snapshot: { ...useApp.getState().snapshot!, recording: true } }));
  fireEvent.click(button("Stop"));

  expect(invoke).toHaveBeenCalledWith("recording_stop");
  expect(invoke).not.toHaveBeenCalledWith("recording_start");
  await act(async () => release());
});

test("a reply for the period shown before is not shown under the new one", async () => {
  const b = backend();
  const real = b.invoke.bind(b);
  let release = () => {};
  vi.spyOn(b, "invoke").mockImplementation((name: string, args?: Record<string, unknown>) =>
    name === "export_data" && args?.period === "reset"
      ? new Promise<never>((resolve) => {
          release = () =>
            void real<ExportData>("export_data", { period: "reset" }).then((d) => resolve(d as never));
        })
      : real(name, args),
  );
  render(<ExportSheet />);

  fireEvent.click(screen.getByRole("button", { name: /^TODAY / }));
  expect(await screen.findByText(/^TODAY {2}· {2}/, exact)).toBeInTheDocument();
  await act(async () => release());

  expect(screen.getByTestId("export-label")).toHaveTextContent("since midnight");
  expect(screen.getByText(/^TODAY {2}· {2}/, exact)).toBeInTheDocument();
  expect(screen.queryByText(/^SINCE RESET {2}· {2}/, exact)).toBeNull();
});

test("Open folder opens the export folder without a toast", async () => {
  const { invoke, release } = answer("open_folder", "C:\\MiningSentry\\exports");
  render(<ExportSheet />);
  await screen.findByText(/^SINCE RESET {2}· {2}/, exact);
  expect(screen.getByText("C:\\MiningSentry\\exports", exact)).toBeInTheDocument();
  const folder = button("Open folder");

  fireEvent.click(folder);

  expect(folder).toBeDisabled();
  expect(invoke).toHaveBeenCalledWith("open_folder", { kind: "exports" });
  await act(async () => release());
  expect(folder).toBeEnabled();
  expect(toasts()).toEqual([]);
});
