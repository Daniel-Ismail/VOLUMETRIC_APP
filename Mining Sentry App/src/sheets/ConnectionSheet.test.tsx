import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { backend } from "../backend";
import { mockBackend } from "../backend/mock";
import type { AppInfo, LinkState, PortEntry } from "../backend/types";
import { fixtureSnapshot } from "../panels/testing";
import { useApp } from "../state/store";
import { activePort } from "./ConnectionControls";
import { ConnectionSheet } from "./ConnectionSheet";

const PORTS: PortEntry[] = [
  { device: "COM3", description: "USB Serial Device" },
  { device: "COM7", description: "USB-SERIAL CH340 (long name)" },
];
const STARTED = "C:\\MiningSentry\\data\\recordings\\tof_rec.csv";
const SAVED = "recording saved  ·  tof_rec.csv  +  tof_rec_kpi.csv";

/** Answers ports_list with `ports` and `replies` by command name; everything else with null. */
function fakeInvoke(replies: Record<string, unknown> = {}, ports = PORTS) {
  return vi.spyOn(backend(), "invoke").mockImplementation(async (cmd: string) => {
    if (cmd === "ports_list") return ports;
    if (cmd in replies) return replies[cmd];
    return null;
  });
}

/** Shows the committed snapshot with `link` and, with `frames`, a recording of that many. */
function show(link: Partial<LinkState> = {}, frames: number | null = null) {
  const snap = fixtureSnapshot();
  snap.link = { text: "NOT CONNECTED", ok: false, demo: false, replay: false, ...link };
  snap.recording = frames !== null;
  snap.recording_frames = frames ?? 0;
  act(() => useApp.setState({ snapshot: snap }));
}

/** Opens the sheet and waits for its ports. */
async function open() {
  render(<ConnectionSheet />);
  const port = screen.getByRole("combobox", { name: "SERIAL PORT · USB-UART 921600 8N1" }) as HTMLSelectElement;
  await waitFor(() => expect(port.textContent).not.toBe("—"));
  return port;
}

const click = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const toasts = () => useApp.getState().toasts.map((t) => [t.text, t.tone]);

beforeEach(() => {
  useApp.setState({ sheet: "connection", toasts: [], pickedPort: null, appInfo: null });
  show();
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("the connection sheet connects and records", async () => {
  const invoke = fakeInvoke({ recording_start: STARTED, recording_stop: SAVED });
  const port = await open();
  expect(screen.getByRole("dialog", { name: "Connection" })).toHaveStyle({ width: "560px" });
  expect(invoke.mock.calls).toEqual([["ports_list"]]);
  // A description is cut to 22 characters, as the viewer's.
  expect([...port.options].map((o) => o.textContent)).toEqual([
    "COM3 · USB Serial Device", "COM7 · USB-SERIAL CH340 (long",
  ]);

  fireEvent.change(port, { target: { value: "COM7" } });
  await click("Connect");
  expect(invoke.mock.calls.slice(1)).toEqual([
    ["source_connect", { kind: "serial", port: "COM7" }],
    ["ports_list"],
  ]);
  expect(port.value).toBe("COM7");

  expect(screen.getByText("Recording off")).toBeInTheDocument();
  await click("Record");
  expect(invoke).toHaveBeenLastCalledWith("recording_start");
  expect(toasts()).toEqual([[STARTED, "ok"]]);
  show({}, 1284);
  expect(screen.getByText("Recording · 1,284 frames")).toBeInTheDocument();
  await click("Stop");
  expect(invoke).toHaveBeenLastCalledWith("recording_stop");
  expect(toasts()[1]).toEqual([SAVED, "ok"]);
});

test("a port picked and not connected is still picked when the sheet opens again", async () => {
  fakeInvoke();
  show({ text: "COM3 · 921600", ok: true });
  const reopen = async () => {
    act(() => useApp.getState().closeSheet());
    act(() => useApp.getState().openSheet("connection"));
    const list = screen.getByRole("combobox") as HTMLSelectElement;
    await waitFor(() => expect(list).toBeEnabled());
    return list;
  };
  fireEvent.change(await open(), { target: { value: "COM7" } });
  expect((await reopen()).value).toBe("COM7");
  // Once connected it is the port in use that counts.
  await click("Connect");
  expect((await reopen()).value).toBe("COM3");
});

test("a picked port is forgotten only once its connect is answered", async () => {
  const invoke = fakeInvoke();
  fireEvent.change(await open(), { target: { value: "COM7" } });
  let answer = (_: unknown) => {};
  invoke.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  await click("Connect");
  expect(useApp.getState().pickedPort).toBe("COM7");
  await act(async () => answer(null));
  await waitFor(() => expect(useApp.getState().pickedPort).toBeNull());

  // A connect that fails leaves the pick as it was.
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "COM3" } });
  await waitFor(() => expect(screen.getByRole("button", { name: "Connect" })).toBeEnabled());
  invoke.mockRejectedValueOnce("the engine is gone");
  await click("Connect");
  expect(toasts()).toEqual([["the engine is gone", "bad"]]);
  expect(useApp.getState().pickedPort).toBe("COM3");
});

test("the port in use is chosen and marked, and offers Reconnect", async () => {
  fakeInvoke();
  show({ text: "COM7 · 921600", ok: true });
  const port = await open();
  expect(port.value).toBe("COM7");
  expect(port.selectedOptions[0]).toHaveTextContent(/^● COM7 · /);
  expect(screen.getByRole("button", { name: "Reconnect" })).toBeInTheDocument();
  expect(screen.getByText("COM7 · 921600")).toBeInTheDocument();
});

test("without a port there is nothing to connect, and Scan looks again", async () => {
  const ports: PortEntry[] = [];
  fakeInvoke({}, ports);
  const port = await open();
  expect(port).toHaveTextContent("NO COM PORT FOUND");
  expect(port).toBeDisabled();
  expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled();
  ports.push(PORTS[0]);
  await click("Scan");
  expect(port.value).toBe("COM3");
  expect(screen.getByRole("button", { name: "Connect" })).toBeEnabled();
});

test("Demo connects the simulated belt; a refusal is toasted", async () => {
  const invoke = fakeInvoke();
  await open();
  await click("Demo");
  expect(invoke).toHaveBeenCalledWith("source_connect", { kind: "demo" });
  show({ text: "DEMO · simulated belt", ok: true, demo: true });
  expect(screen.getAllByText("DEMO · simulated belt")[0]).toHaveClass("text-ok");
  invoke.mockRejectedValueOnce("the engine is gone");
  await click("Demo");
  expect(toasts()).toEqual([["the engine is gone", "bad"]]);
});

test("Replay picks a frames file and plays it", async () => {
  const invoke = fakeInvoke();
  const path = "C:\\MiningSentry\\data\\recordings\\tof_rec_frames.csv";
  const pick = vi
    .spyOn(backend(), "pickFile")
    .mockResolvedValueOnce(path)
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce("no dialog");
  await open();
  await click("Replay");
  expect(invoke).toHaveBeenCalledWith("source_connect", { kind: "replay", path });
  expect(pick).toHaveBeenCalledWith(
    expect.objectContaining({ extensions: ["csv"], filterName: "Frame recordings (*_frames.csv)" }),
  );
  invoke.mockClear();
  await click("Replay");
  expect(invoke).not.toHaveBeenCalled();
  await click("Replay");
  expect(toasts()).toEqual([["no dialog", "bad"]]);
});

test("the folders open without a toast", async () => {
  const invoke = fakeInvoke();
  await open();
  await click("Open recordings folder");
  expect(invoke).toHaveBeenLastCalledWith("open_folder", { kind: "recordings" });
  await click("Open exports folder");
  expect(invoke).toHaveBeenLastCalledWith("open_folder", { kind: "exports" });
  expect(toasts()).toEqual([]);
});

test("the caption of the port list names the baud rate the app runs at", async () => {
  fakeInvoke();
  await open();
  const mock = mockBackend();
  const info = await mock.invoke<AppInfo>("app_info");
  mock.dispose();
  expect(info.baud).toBe(921600);
  act(() => useApp.setState({ appInfo: { ...info, baud: 115200 } }));
  expect(screen.getByRole("combobox", { name: "SERIAL PORT · USB-UART 115200 8N1" })).toBeInTheDocument();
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

test("the buttons take no second click until the app has answered", async () => {
  const invoke = fakeInvoke();
  const pick = vi.spyOn(backend(), "pickFile").mockReturnValue(new Promise(() => {}));
  await open();
  invoke.mockClear();
  invoke.mockReturnValue(new Promise(() => {}));

  for (const name of [
    "Scan", "Connect", "Demo", "Replay", "Record", "Open recordings folder", "Open exports folder",
  ]) {
    const b = screen.getByRole("button", { name });
    fireEvent.click(b);
    fireEvent.click(b);
    expect(b).toBeDisabled();
  }

  expect(invoke.mock.calls).toEqual([
    ["ports_list"],
    ["source_connect", { kind: "serial", port: "COM3" }],
    ["source_connect", { kind: "demo" }],
    ["recording_start"],
    ["open_folder", { kind: "recordings" }],
    ["open_folder", { kind: "exports" }],
  ]);
  expect(pick).toHaveBeenCalledTimes(1);
});
