import { render } from "@testing-library/react";
import { FitLines, fitMinimum } from "./FitLines";

/** Every observed box reports `width` × `height`. */
function boxOf(width: number, height: number) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe() {
        this.cb([{ contentRect: { width, height } } as ResizeObserverEntry], this as never);
      }
      disconnect() {}
    },
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function fontOf(container: HTMLElement): string {
  return container.querySelector("pre")!.style.fontSize;
}

test("the lines take a whole pixel size that fits, so no engine rounds them wider", () => {
  // 10 characters in 70 px: 11.67 px fits, 11 px is used.
  boxOf(70, 200);
  const { container } = render(<FitLines lines={["0123456789"]} />);
  expect(fontOf(container)).toBe("11px");
});

test("the size stays within 7 .. 13 px", () => {
  boxOf(1000, 1000);
  const wide = render(<FitLines lines={["ab"]} />);
  expect(fontOf(wide.container)).toBe("13px");
  wide.unmount();
  boxOf(20, 20);
  const narrow = render(<FitLines lines={["0123456789"]} />);
  expect(fontOf(narrow.container)).toBe("7px");
});

test("the columns asked for fit, not only the longest line", () => {
  // 50 columns in 300 px: 10 px, though the line itself is short.
  boxOf(300, 200);
  const { container } = render(<FitLines lines={["ab"]} cols={50} />);
  expect(fontOf(container)).toBe("10px");
});

test("before the box is measured the lines take 11 px", () => {
  const { container } = render(<FitLines lines={["0123456789"]} />);
  expect(fontOf(container)).toBe("11px");
});

test("fitMinimum is the room the lines need at the smallest size", () => {
  // 50 columns of 0.6 × 7 px, 8 lines of 1.3 × 7 px, in whole pixels.
  expect(fitMinimum(50, 8)).toEqual({ w: 210, h: 73 });
});
