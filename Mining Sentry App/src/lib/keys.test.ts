import { bindKeys, type KeyHandlers } from "./keys";

function handlers(): KeyHandlers {
  return {
    pause: vi.fn(),
    resetView: vi.fn(),
    spikeMonitor: vi.fn(),
    dashboard: vi.fn(),
    exportPanel: vi.fn(),
    shortcuts: vi.fn(),
    close: vi.fn(),
  };
}

function press(target: EventTarget, key: string, init: KeyboardEventInit = {}) {
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));
}

test("keys are ignored in inputs", () => {
  const h = handlers();
  const unbind = bindKeys(h);
  const input = document.createElement("input");
  document.body.append(input);
  try {
    press(input, " ");
    press(input, "r");
    press(input, "?");
    for (const fn of Object.values(h)) expect(fn).not.toHaveBeenCalled();
  } finally {
    unbind();
    input.remove();
  }
});

test("each key calls its handler", () => {
  const h = handlers();
  const unbind = bindKeys(h);
  press(document, " ");
  press(document, "r");
  press(document, "R", { shiftKey: true });
  press(document, "m");
  press(document, "d");
  press(document, "E", { shiftKey: true });
  press(document, "?", { shiftKey: true });
  press(document, "Escape");
  press(document, "d", { ctrlKey: true });
  unbind();
  press(document, " ");
  expect(h.pause).toHaveBeenCalledTimes(1);
  expect(h.resetView).toHaveBeenCalledTimes(2);
  expect(h.spikeMonitor).toHaveBeenCalledTimes(1);
  expect(h.dashboard).toHaveBeenCalledTimes(1);
  expect(h.exportPanel).toHaveBeenCalledTimes(1);
  expect(h.shortcuts).toHaveBeenCalledTimes(1);
  expect(h.close).toHaveBeenCalledTimes(1);
});

test("Escape is left alone when there is nothing to close", () => {
  const h = handlers();
  const unbind = bindKeys(h);
  const free = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  document.dispatchEvent(free);
  expect(h.close).toHaveBeenCalledTimes(1);
  expect(free.defaultPrevented).toBe(false);
  vi.mocked(h.close).mockReturnValue(true);
  const used = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  document.dispatchEvent(used);
  expect(used.defaultPrevented).toBe(true);
  unbind();
});
