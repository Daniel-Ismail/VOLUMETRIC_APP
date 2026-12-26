import { bindKeys, KEY_TABLE, type KeyHandlers } from "./keys";

function handlers(): KeyHandlers {
  return {
    pause: vi.fn(),
    resetView: vi.fn(),
    page: vi.fn(),
    alerts: vi.fn(),
    history: vi.fn(),
    exportSheet: vi.fn(),
    adjust: vi.fn(),
    shortcuts: vi.fn(),
    escape: vi.fn(),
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
    press(input, "1");
    press(input, "a");
    press(input, "A", { shiftKey: true });
    press(input, "Escape");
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
  press(document, "a");
  press(document, "A", { shiftKey: true });
  press(document, "?", { shiftKey: true });
  press(document, "Escape");
  press(document, "d", { ctrlKey: true });
  unbind();
  press(document, " ");
  expect(h.pause).toHaveBeenCalledTimes(1);
  expect(h.resetView).toHaveBeenCalledTimes(2);
  expect(h.alerts).toHaveBeenCalledTimes(1);
  expect(h.history).toHaveBeenCalledTimes(1);
  expect(h.exportSheet).toHaveBeenCalledTimes(1);
  expect(h.adjust).toHaveBeenCalledTimes(2);
  expect(h.shortcuts).toHaveBeenCalledTimes(1);
  expect(h.escape).toHaveBeenCalledTimes(1);
});

test("digits name the pages in the sidebar's order", () => {
  const h = handlers();
  const unbind = bindKeys(h);
  for (const key of ["1", "2", "3", "4", "5", "6", "7", "0"]) press(document, key);
  unbind();
  expect(vi.mocked(h.page).mock.calls.flat()).toEqual(["live", "sensors", "data", "history", "alerts", "settings"]);
});

test("the key reference lists every key", () => {
  expect(KEY_TABLE).toEqual([
    ["Space", "Pause / resume"],
    ["R", "Reset the 3D view"],
    ["1 … 6", "Pages"],
    ["M", "Alerts"],
    ["D", "History"],
    ["E", "Export"],
    ["A", "Adjust the view, filter, belt and units"],
    ["?", "This sheet"],
    ["Esc", "Close a sheet or restore a card"],
  ]);
});

test("Escape is left alone when there is nothing to close", () => {
  const h = handlers();
  const unbind = bindKeys(h);
  const free = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  document.dispatchEvent(free);
  expect(h.escape).toHaveBeenCalledTimes(1);
  expect(free.defaultPrevented).toBe(false);
  vi.mocked(h.escape).mockReturnValue(true);
  const used = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  document.dispatchEvent(used);
  expect(used.defaultPrevented).toBe(true);
  unbind();
});

test("while the keys rest only Escape is heard", () => {
  const h = handlers();
  let resting = true;
  const unbind = bindKeys(h, () => resting);
  for (const key of [" ", "e", "1", "Escape"]) press(document, key);
  expect(h.pause).not.toHaveBeenCalled();
  expect(h.exportSheet).not.toHaveBeenCalled();
  expect(h.page).not.toHaveBeenCalled();
  expect(h.escape).toHaveBeenCalledTimes(1);
  resting = false;
  press(document, " ");
  unbind();
  expect(h.pause).toHaveBeenCalledTimes(1);
});

/** The window's keys heard while `el` has the focus. */
function heard(el: HTMLElement): string[] {
  const h = handlers();
  const unbind = bindKeys(h);
  document.body.append(el);
  try {
    for (const key of ["Escape", " ", "r", "1"]) press(el, key);
  } finally {
    unbind();
    el.remove();
  }
  return Object.entries(h).filter(([, fn]) => vi.mocked(fn).mock.calls.length > 0).map(([name]) => name).sort();
}

function input(type: string): HTMLInputElement {
  return Object.assign(document.createElement("input"), { type });
}

test("a slider, a checkbox and a list leave the window the keys they do not use", () => {
  expect(heard(input("range"))).toEqual(["escape", "page", "pause", "resetView"]);
  // Space ticks a checkbox.
  expect(heard(input("checkbox"))).toEqual(["escape", "page", "resetView"]);
  // A list opens on Space and picks by letters.
  expect(heard(document.createElement("select"))).toEqual(["escape"]);
});

test.each(["text", "number", "time", "date", "datetime-local"])("a field of type %s keeps every key", (type) => {
  expect(heard(input(type))).toEqual([]);
});
