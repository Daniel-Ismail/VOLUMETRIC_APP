import "@testing-library/jest-dom/vitest";

// jsdom has no ResizeObserver; the drawings only need one to exist.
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

// jsdom has no canvas and says so on the console each time one is asked for a context; answer
// as a browser without that context does. The chart library measures its texts without one.
HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
