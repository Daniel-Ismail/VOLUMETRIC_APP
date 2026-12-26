import { domToPng } from "modern-screenshot";
import { registerView3DCapture } from "../panels/capture";
import { useApp } from "../state/store";
import { saveSnapshot } from "./actions";

const invoke = vi.fn();
vi.mock("../backend", () => ({ backend: () => ({ invoke }) }));
vi.mock("modern-screenshot", () => ({ domToPng: vi.fn() }));
const drawWindow = vi.mocked(domToPng);

beforeEach(() => {
  invoke.mockReset();
  // The window gives no picture unless a test says otherwise.
  drawWindow.mockReset().mockResolvedValue("data:,");
  useApp.setState({ toasts: [] });
  document.body.innerHTML = "";
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,AA");
});

afterEach(() => vi.restoreAllMocks());

const toastTexts = () => useApp.getState().toasts.map((t) => t.text);

test("a snapshot without a picture to capture says so in a toast", async () => {
  await saveSnapshot();
  expect(invoke).not.toHaveBeenCalled();
  expect(toastTexts()).toEqual(["could not save the snapshot: nothing to capture"]);
});

test("with the 3D view closed another canvas is not saved", async () => {
  document.body.append(document.createElement("canvas"));
  await saveSnapshot();
  expect(invoke).not.toHaveBeenCalled();
  expect(toastTexts()).toEqual(["could not save the snapshot: nothing to capture"]);
});

test("the picture of the whole window is saved and its file named in a toast", async () => {
  drawWindow.mockResolvedValue("data:image/png;base64,V0lO");
  const view3D = vi.fn(() => "data:image/png;base64,AA");
  const withdraw = registerView3DCapture(view3D);
  invoke.mockResolvedValue("C:\\MiningSentry\\exports\\tof_snapshot_20261212_101500.png");
  try {
    await saveSnapshot();
  } finally {
    withdraw();
  }
  expect(invoke.mock.calls).toEqual([["save_snapshot_png", { base64: "V0lO" }]]);
  expect(view3D).not.toHaveBeenCalled();
  expect(toastTexts()).toEqual(["Snapshot saved · tof_snapshot_20261212_101500.png"]);
});

test("falls_back_to_the_3d_view", async () => {
  drawWindow.mockRejectedValue(new Error("the image could not be decoded"));
  const withdraw = registerView3DCapture(() => "data:image/png;base64,AA");
  invoke.mockResolvedValue("C:\\MiningSentry\\exports\\tof_snapshot_20261212_101500.png");
  try {
    await saveSnapshot();
  } finally {
    withdraw();
  }
  expect(invoke.mock.calls).toEqual([["save_snapshot_png", { base64: "data:image/png;base64,AA" }]]);
  expect(toastTexts()).toEqual(["Snapshot of the 3D view saved · the window could not be captured"]);
});

test("a snapshot the app could not write leaves its message to the footer", async () => {
  drawWindow.mockResolvedValue("data:image/png;base64,V0lO");
  const withdraw = registerView3DCapture(() => "data:image/png;base64,AA");
  invoke.mockRejectedValue("Access is denied. (os error 5)");
  try {
    await saveSnapshot();
  } finally {
    withdraw();
  }
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(toastTexts()).toEqual([]);
});

test("the open 3D view's picture is the one saved", async () => {
  document.body.append(document.createElement("canvas"));
  const withdraw = registerView3DCapture(() => "data:image/png;base64,3D");
  invoke.mockResolvedValue("saved");
  try {
    await saveSnapshot();
  } finally {
    withdraw();
  }
  expect(invoke).toHaveBeenCalledWith("save_snapshot_png", { base64: "data:image/png;base64,3D" });
});
