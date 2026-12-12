import { registerView3DCapture } from "../panels/capture";
import { useApp } from "../state/store";
import { saveSnapshot } from "./actions";

const invoke = vi.fn();
vi.mock("../backend", () => ({ backend: () => ({ invoke }) }));

beforeEach(() => {
  invoke.mockReset();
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

test("a saved snapshot leaves its message to the footer", async () => {
  const withdraw = registerView3DCapture(() => "data:image/png;base64,AA");
  invoke.mockResolvedValue("C:\\MiningSentry\\exports\\tof_snapshot_20261212_101500.png");
  try {
    await saveSnapshot();
  } finally {
    withdraw();
  }
  expect(invoke).toHaveBeenCalledWith("save_snapshot_png", { base64: "data:image/png;base64,AA" });
  expect(toastTexts()).toEqual([]);
});

test("a snapshot the app could not write leaves its message to the footer", async () => {
  const withdraw = registerView3DCapture(() => "data:image/png;base64,AA");
  invoke.mockRejectedValue("Access is denied. (os error 5)");
  try {
    await saveSnapshot();
  } finally {
    withdraw();
  }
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
