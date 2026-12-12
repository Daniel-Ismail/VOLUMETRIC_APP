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

test("a saved snapshot leaves its message to the footer", async () => {
  document.body.append(document.createElement("canvas"));
  invoke.mockResolvedValue("C:\\MiningSentry\\exports\\tof_snapshot_20261212_101500.png");
  await saveSnapshot();
  expect(invoke).toHaveBeenCalledWith("save_snapshot_png", { base64: "data:image/png;base64,AA" });
  expect(toastTexts()).toEqual([]);
});

test("a snapshot the app could not write leaves its message to the footer", async () => {
  document.body.append(document.createElement("canvas"));
  invoke.mockRejectedValue("Access is denied. (os error 5)");
  await saveSnapshot();
  expect(toastTexts()).toEqual([]);
});

test("the 3D view's canvas is the one captured", async () => {
  const marked = document.createElement("canvas");
  marked.dataset.snapshot = "";
  marked.toDataURL = () => "data:image/png;base64,3D";
  document.body.append(document.createElement("canvas"), marked);
  invoke.mockResolvedValue("saved");
  await saveSnapshot();
  expect(invoke).toHaveBeenCalledWith("save_snapshot_png", { base64: "data:image/png;base64,3D" });
});
