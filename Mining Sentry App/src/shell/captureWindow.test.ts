import { domToPng } from "modern-screenshot";
import { captureWindow } from "./captureWindow";

vi.mock("modern-screenshot", () => ({ domToPng: vi.fn() }));
const draw = vi.mocked(domToPng);

beforeEach(() => {
  draw.mockReset();
});
afterEach(() => vi.useRealTimers());

test("the whole document is drawn at its own size and given as bare base64", async () => {
  draw.mockResolvedValue("data:image/png;base64,V0lO");
  expect(await captureWindow()).toBe("V0lO");
  expect(draw).toHaveBeenCalledWith(document.documentElement, expect.objectContaining({ scale: 1 }));
});

test.each(["", "data:,", "data:image/png;base64,"])("an empty result (%j) is no picture", async (result) => {
  draw.mockResolvedValue(result);
  expect(await captureWindow()).toBeNull();
});

test("a drawing that fails is no picture", async () => {
  draw.mockRejectedValue(new Error("the image could not be decoded"));
  expect(await captureWindow()).toBeNull();
  draw.mockImplementation(() => {
    throw new Error("no canvas");
  });
  expect(await captureWindow()).toBeNull();
});

test("a drawing is given up after 8 s", async () => {
  vi.useFakeTimers();
  draw.mockReturnValue(new Promise(() => {}));
  const settled = vi.fn();
  void captureWindow().then(settled);
  await vi.advanceTimersByTimeAsync(7999);
  expect(settled).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(settled).toHaveBeenCalledWith(null);
});

test("no timer is left behind by a drawing that is done", async () => {
  vi.useFakeTimers();
  draw.mockResolvedValue("data:image/png;base64,V0lO");
  await captureWindow();
  expect(vi.getTimerCount()).toBe(0);
});
