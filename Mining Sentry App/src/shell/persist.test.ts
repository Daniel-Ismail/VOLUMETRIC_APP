import { forgetOldLayout, loadPageState, PAGE_KEY, savePageState } from "./persist";

beforeEach(() => localStorage.clear());

test("a malformed or old value falls back", () => {
  const start = { page: "live", maximised: {} };
  expect(loadPageState()).toEqual(start);
  for (const bad of ["{bad", "null", "3", "[]", '{"page":"toolbar"}', '{"page":7,"maximised":[1]}']) {
    localStorage.setItem(PAGE_KEY, bad);
    expect(loadPageState(), bad).toEqual(start);
  }
  localStorage.setItem("layout.v1", "x");
  forgetOldLayout();
  expect(localStorage.getItem("layout.v1")).toBeNull();
});

test("what is saved comes back, without the pages and cards it does not know", () => {
  savePageState({ page: "alerts", maximised: { live: "view3d" } });
  expect(loadPageState()).toEqual({ page: "alerts", maximised: { live: "view3d" } });
  localStorage.setItem(
    PAGE_KEY,
    JSON.stringify({ page: "data", maximised: { live: "view3d", dock: "a", sensors: 4, history: "" } }),
  );
  expect(loadPageState()).toEqual({ page: "data", maximised: { live: "view3d" } });
});

test("a storage that refuses does not throw", () => {
  const refuse = () => {
    throw new Error("blocked");
  };
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(refuse);
  try {
    expect(loadPageState()).toEqual({ page: "live", maximised: {} });
    expect(() => savePageState({ page: "data", maximised: {} })).not.toThrow();
    expect(() => forgetOldLayout()).not.toThrow();
  } finally {
    vi.restoreAllMocks();
  }
});
