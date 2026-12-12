import "@testing-library/jest-dom/vitest";

// jsdom has no ResizeObserver; the dock only needs one to exist.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
