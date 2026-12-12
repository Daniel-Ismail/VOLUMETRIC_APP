import "@testing-library/jest-dom/vitest";

// jsdom has no ResizeObserver; the dock only needs one to exist.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// jsdom has no matchMedia; uPlot asks it for the pixel ratio when it loads. The system theme
// reads as dark, as it does where the query cannot be asked.
globalThis.matchMedia ??= (query: string) =>
  ({
    matches: query.includes("prefers-color-scheme: dark"),
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  }) as MediaQueryList;
