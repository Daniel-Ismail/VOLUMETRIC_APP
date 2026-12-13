import { act, fireEvent, getDefaultNormalizer, render, screen, waitFor } from "@testing-library/react";
import { backend } from "../backend";
import type { PortEntry } from "../backend/types";
import { useApp } from "../state/store";
import { activePort, Connection } from "./Connection";
import { fixtureSnapshot } from "./testing";

const PORTS: PortEntry[] = [
  { device: "COM3", description: "USB Serial Device" },
  { device: "COM7", description: "USB-SERIAL CH340" },
];

/** Texts as written, space for space. */
const exact = { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) };

/** The button whose text is `text`, space for space. */
function button(text: string): HTMLElement {
  return screen.getByText(text, exact).closest("button")!;
}

/** Answers ports_list with PORTS and `replies` by command name; everything else with null. */
function fakeInvoke(replies: Record<string, unknown> = {}) {
  return vi.spyOn(backend(), "invoke").mockImplementation(async (cmd: string) => {
    if (cmd === "ports_list") return PORTS;
    if (cmd in replies) return replies[cmd];
    return null;
  });
}

/** The committed snapshot with the link not connected and no recording. */
function notConnected() {
  const snap = fixtureSnapshot();
  snap.link = { text: "NOT CONNECTED", ok: false, demo: false, replay: false };
  snap.recording = false;
  return snap;
}

beforeEach(() => {
  useApp.setState({ snapshot: notConnected(), toasts: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("lists ports and connects", async () => {
  const invoke = fakeInvoke();
  render(<Connection />);

  expect(screen.getByText("SERIAL PORT   ·   USB-UART  921600 8N1", exact)).toBeInTheDocument();
  const port = (await screen.findByText("COM3  ·  USB Serial Device", exact)).closest("button")!;
  fireEvent.click(screen.getByRole("button", { name: "CONNECT" }));

  expect(invoke).toHaveBeenCalledWith("ports_list");
  expect(invoke).toHaveBeenCalledWith("source_connect", { kind: "serial", port: "COM3" });

  fireEvent.click(screen.getByRole("button", { name: "▶" }));
  expect(port.textContent).toBe("COM7  ·  USB-SERIAL CH340");
  fireEvent.click(screen.getByRole("button", { name: "▶" }));
  expect(port.textContent).toBe("COM3  ·  USB Serial Device");
});

test("the port in use is marked and offers RECONNECT", async () => {
  fakeInvoke();
  const snap = notConnected();
  snap.link = { text: "COM7 · 921600", ok: true, demo: false, replay: false };
  useApp.setState({ snapshot: snap });
  render(<Connection />);

  expect((await screen.findByText("● COM7  ·  USB-SERIAL CH340", exact)).closest("button")).not.toBeNull();
  expect(screen.getByRole("button", { name: "RECONNECT" })).toBeInTheDocument();
  expect(screen.getByText("COM7 · 921600")).toBeInTheDocument();
});

test("DEMO connects the demo source", async () => {
  const invoke = fakeInvoke();
  render(<Connection />);

  fireEvent.click(button("DEMO  ·  simulated belt"));

  expect(invoke).toHaveBeenCalledWith("source_connect", { kind: "demo" });
});

test("a refused connection is toasted", async () => {
  vi.spyOn(backend(), "invoke").mockImplementation(async (cmd: string) => {
    if (cmd === "ports_list") return PORTS;
    throw "the engine is gone";
  });
  render(<Connection />);

  fireEvent.click(button("DEMO  ·  simulated belt"));

  await waitFor(() =>
    expect(useApp.getState().toasts.map((t) => [t.text, t.tone])).toContainEqual(["the engine is gone", "bad"]),
  );
});

test("REPLAY picks a frames file and plays it", async () => {
  const invoke = fakeInvoke();
  const path = "C:\\MiningSentry\\data\\recordings\\tof_rec_frames.csv";
  const pick = vi.spyOn(backend(), "pickFile").mockResolvedValueOnce(path).mockResolvedValueOnce(null);
  render(<Connection />);

  fireEvent.click(screen.getByRole("button", { name: "OPEN RECORDING" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("source_connect", { kind: "replay", path }));
  expect(pick).toHaveBeenCalledWith(
    expect.objectContaining({ extensions: ["csv"], filterName: "Frame recordings (*_frames.csv)" }),
  );

  invoke.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "OPEN RECORDING" }));
  await waitFor(() => expect(pick).toHaveBeenCalledTimes(2));
  expect(invoke).not.toHaveBeenCalledWith("source_connect", expect.anything());
});

test("RECORD toggles and toasts the reply", async () => {
  const started = "C:\\MiningSentry\\data\\recordings\\tof_rec.csv";
  const saved = "recording saved  ·  tof_rec.csv  +  tof_rec_kpi.csv";
  const invoke = fakeInvoke({ recording_start: started, recording_stop: saved });
  render(<Connection />);

  fireEvent.click(button("●  RECORD"));
  expect(invoke).toHaveBeenCalledWith("recording_start");
  await waitFor(() =>
    expect(useApp.getState().toasts.map((t) => [t.text, t.tone])).toContainEqual([started, "ok"]),
  );

  act(() => useApp.setState({ snapshot: { ...useApp.getState().snapshot!, recording: true } }));
  fireEvent.click(button("■  STOP RECORDING"));
  expect(invoke).toHaveBeenCalledWith("recording_stop");
  await waitFor(() =>
    expect(useApp.getState().toasts.map((t) => [t.text, t.tone])).toContainEqual([saved, "ok"]),
  );
});

test("OPEN FOLDER opens the exports and the recordings", async () => {
  const invoke = fakeInvoke();
  render(<Connection />);

  fireEvent.click(screen.getByRole("button", { name: "OPEN FOLDER exports" }));
  fireEvent.click(screen.getByRole("button", { name: "OPEN FOLDER recordings" }));

  expect(invoke).toHaveBeenCalledWith("open_folder", { kind: "exports" });
  expect(invoke).toHaveBeenCalledWith("open_folder", { kind: "recordings" });
  expect(useApp.getState().toasts).toEqual([]);
});

test("the port in use is read from every form of the link", () => {
  const serial = (text: string) => ({ text, ok: false, demo: false, replay: false });

  expect(activePort(serial("COM3 · connecting"))).toBe("COM3");
  expect(activePort(serial("COM3 · SerialException"))).toBe("COM3");
  expect(activePort({ ...serial("COM3 · 921600"), ok: true })).toBe("COM3");
  expect(activePort(serial("NO COM PORT FOUND"))).toBeNull();
  expect(activePort(serial("NOT CONNECTED"))).toBeNull();
  expect(activePort({ text: "DEMO · simulated belt", ok: true, demo: true, replay: false })).toBeNull();
  expect(activePort({ text: "REPLAY · tof_rec", ok: true, demo: false, replay: true })).toBeNull();
  expect(activePort(undefined)).toBeNull();
});

test("a second click on RECORD while the first call is pending sends nothing", async () => {
  let finish: (reply: string) => void = () => {};
  const invoke = vi.spyOn(backend(), "invoke").mockImplementation(async (cmd: string) => {
    if (cmd === "ports_list") return PORTS;
    if (cmd === "recording_start") return new Promise<string>((resolve) => (finish = resolve));
    return null;
  });
  render(<Connection />);

  const record = button("●  RECORD");
  fireEvent.click(record);
  fireEvent.click(record);

  expect(invoke.mock.calls.filter(([cmd]) => cmd === "recording_start")).toHaveLength(1);
  expect(record).toBeDisabled();
  await act(async () => finish("C:\\MiningSentry\\data\\recordings\\tof_rec.csv"));
  expect(record).toBeEnabled();
});

test("the buttons take no second click until the app has answered", async () => {
  // The list is read once when the panel opens; every later command waits for good.
  let listed = false;
  const invoke = vi.spyOn(backend(), "invoke").mockImplementation((cmd: string) => {
    if (cmd === "ports_list" && !listed) {
      listed = true;
      return Promise.resolve(PORTS as never);
    }
    return new Promise(() => {});
  });
  const pick = vi.spyOn(backend(), "pickFile").mockReturnValue(new Promise(() => {}));
  render(<Connection />);
  await screen.findByText("COM3  ·  USB Serial Device", exact);
  invoke.mockClear();

  const buttons = [
    screen.getByRole("button", { name: "SCAN" }),
    screen.getByRole("button", { name: "CONNECT" }),
    button("DEMO  ·  simulated belt"),
    screen.getByRole("button", { name: "OPEN RECORDING" }),
    screen.getByRole("button", { name: "OPEN FOLDER exports" }),
    screen.getByRole("button", { name: "OPEN FOLDER recordings" }),
  ];
  for (const b of buttons) {
    fireEvent.click(b);
    fireEvent.click(b);
    expect(b).toBeDisabled();
  }

  expect(invoke.mock.calls).toEqual([
    ["ports_list"],
    ["source_connect", { kind: "serial", port: "COM3" }],
    ["source_connect", { kind: "demo" }],
    ["open_folder", { kind: "exports" }],
    ["open_folder", { kind: "recordings" }],
  ]);
  expect(pick).toHaveBeenCalledTimes(1);
});
