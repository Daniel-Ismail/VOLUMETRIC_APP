import { forgetOldLayout, loadPageState, PAGE_KEY, savePageState } from "./persist";

beforeEach(() => localStorage.clear());

test("a malformed or old value falls back", () => {
  const start = { page: "live", maximised: {}, coverage: true, mesh: true };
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
  const kept = { page: "alerts", maximised: { live: "view3d" }, coverage: false, mesh: true } as const;
  savePageState(kept);
  expect(loadPageState()).toEqual(kept);
  savePageState({ ...kept, coverage: true, mesh: false });
  expect(loadPageState()).toEqual({ ...kept, coverage: true, mesh: false });
  localStorage.setItem(
    PAGE_KEY,
    JSON.stringify({ page: "data", maximised: { live: "view3d", dock: "a", sensors: 4, history: "" } }),
  );
  expect(loadPageState()).toMatchObject({ page: "data", maximised: { live: "view3d" } });
});

test("coverage and mesh are on unless they were turned off", () => {
  expect(PAGE_KEY).toBe("page.v3");
  for (const odd of ['"no"', "0", "null"]) {
    localStorage.setItem(PAGE_KEY, `{"page":"live","coverage":${odd},"mesh":${odd}}`);
    expect(loadPageState(), odd).toMatchObject({ coverage: true, mesh: true });
  }
});

test("the page of the version before is taken over once", () => {
  localStorage.setItem("page.v2", JSON.stringify({ page: "history", maximised: { live: "topview" }, mesh: false }));
  expect(loadPageState()).toEqual({ page: "history", maximised: { live: "topview" }, coverage: true, mesh: true });
  savePageState({ page: "data", maximised: {}, coverage: true, mesh: false });
  expect(loadPageState()).toEqual({ page: "data", maximised: {}, coverage: true, mesh: false });
});

test("a storage that refuses does not throw", () => {
  const refuse = () => {
    throw new Error("blocked");
  };
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(refuse);
  try {
    expect(loadPageState()).toEqual({ page: "live", maximised: {}, coverage: true, mesh: true });
    expect(() => savePageState({ page: "data", maximised: {}, coverage: true, mesh: true })).not.toThrow();
    expect(() => forgetOldLayout()).not.toThrow();
  } finally {
    vi.restoreAllMocks();
  }
});
