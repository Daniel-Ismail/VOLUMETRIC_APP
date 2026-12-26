import { domToPng, type Options } from "modern-screenshot";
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

test("scrolled areas are drawn as they stand, and the button that asked is not greyed", async () => {
  draw.mockResolvedValue("data:image/png;base64,V0lO");
  await captureWindow();
  const { features, onCloneNode } = (draw.mock.calls[0] as unknown as [Node, Options])[1];
  expect(features).toMatchObject({ restoreScrollPosition: true });
  const copy = document.createElement("div");
  copy.innerHTML = '<button data-snapshot-button style="opacity: 0.5"></button><button style="opacity: 0.5"></button>';
  await onCloneNode!(copy);
  // Another button that is off stays greyed.
  expect([...copy.children].map((b) => (b as HTMLElement).style.opacity)).toEqual(["1", "0.5"]);
});

test("a list is drawn with the choice it shows", async () => {
  draw.mockResolvedValue("data:image/png;base64,V0lO");
  await captureWindow();
  const { onCloneNode } = (draw.mock.calls[0] as unknown as [Node, Options])[1];
  const copy = document.createElement("div");
  // As the library leaves it: the choice is an attribute of the list, which draws nothing.
  copy.innerHTML =
    '<select value="AUTO"><option value="THERMAL">THERMAL</option><option value="AUTO">By theme</option><option value="BLUE">BLUE</option></select>';
  await onCloneNode!(copy);
  expect([...copy.querySelectorAll("option")].map((o) => o.hasAttribute("selected"))).toEqual([false, true, false]);
});
