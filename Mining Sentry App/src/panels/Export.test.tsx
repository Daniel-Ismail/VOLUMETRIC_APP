import { act, fireEvent, getDefaultNormalizer, render, screen, waitFor } from "@testing-library/react";
import { backend } from "../backend";
import { decodeSnapshot } from "../backend/decode";
import { mockBackend } from "../backend/mock";
import type { ExportData } from "../backend/types";
import { useApp } from "../state/store";
import { Export } from "./Export";
import { fixtureSnapshot, mockSettings } from "./testing";

/** Texts as written, space for space. */
const exact = { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) };

/** The button whose label is `text`, space for space. */
function button(text: string): HTMLElement {
  return screen.getByText(text, exact).closest("button")!;
}

const toasts = () => useApp.getState().toasts.map((t) => [t.text, t.tone]);

beforeEach(async () => {
  useApp.setState({ snapshot: { ...fixtureSnapshot(), recording: false }, toasts: [] });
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

test("RECORD and STOP follow the snapshot and wait for their replies", async () => {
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
    render(<Export />);
    await screen.findByText(/^SINCE RESET {2}· {2}/, exact);
    expect(screen.getByTestId("export-recording")).toHaveTextContent("off");
    const calls = (cmd: string) => invoke.mock.calls.filter(([name]) => name === cmd).length;

    const record = button("●  RECORD");
    fireEvent.click(record);
    fireEvent.click(record);
    expect(record).toBeDisabled();
    expect(calls("recording_start")).toBe(1);
    await act(async () => held.get("recording_start")!());
    expect(record).toBeEnabled();
    expect(toasts()).toEqual([["C:\\MiningSentry\\exports\\recordings\\tof_rec.csv", "ok"]]);
    await waitFor(() =>
      expect(screen.getByTestId("export-recording").textContent).toMatch(/^● {2}\S+ {2}· {2}[\d,]+ frames {2}· /),
    );
    // The button changes with the snapshot, not with the polled figures.
    expect(screen.getByText("●  RECORD", exact)).toBeInTheDocument();
    await follow(true);

    const stop = button("■  STOP RECORDING");
    fireEvent.click(stop);
    fireEvent.click(stop);
    expect(stop).toBeDisabled();
    expect(calls("recording_stop")).toBe(1);
    await act(async () => held.get("recording_stop")!());
    expect(stop).toBeEnabled();
    expect(toasts()[1]).toEqual(["recording saved  ·  tof_rec.csv  +  tof_rec_kpi.csv", "ok"]);
    await follow(false);
    expect(screen.getByText("●  RECORD", exact)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("export-recording")).toHaveTextContent("off"));
  } finally {
    mock.dispose();
  }
});

test("STOP is sent when the snapshot shows a recording the figures do not show yet", async () => {
  const { invoke, release } = answer("recording_stop", "recording saved  ·  a_frames.csv  +  a_kpi.csv");
  render(<Export />);
  await screen.findByText(/^SINCE RESET {2}· {2}/, exact);
  expect(screen.getByTestId("export-recording")).toHaveTextContent("off");

  // Started elsewhere (CONNECTION, the title bar): the snapshot knows before the next poll.
  act(() => useApp.setState({ snapshot: { ...useApp.getState().snapshot!, recording: true } }));
  fireEvent.click(button("■  STOP RECORDING"));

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
  render(<Export />);

  fireEvent.click(screen.getByRole("button", { name: /^TODAY / }));
  expect(await screen.findByText(/^TODAY {2}· {2}/, exact)).toBeInTheDocument();
  await act(async () => release());

  expect(screen.getByTestId("export-label")).toHaveTextContent("since midnight");
  expect(screen.getByText(/^TODAY {2}· {2}/, exact)).toBeInTheDocument();
  expect(screen.queryByText(/^SINCE RESET {2}· {2}/, exact)).toBeNull();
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
