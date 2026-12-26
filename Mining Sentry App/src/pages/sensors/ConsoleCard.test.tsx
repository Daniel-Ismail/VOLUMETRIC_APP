import { act, fireEvent, render, screen } from "@testing-library/react";
import { fixtureSnapshot } from "../../panels/testing";
import { useApp } from "../../state/store";
import { ConsoleCard } from "./ConsoleCard";

function show(lines: string[]) {
  const snap = fixtureSnapshot();
  snap.raw_lines = lines;
  act(() => useApp.setState({ snapshot: snap }));
}

const shown = () => screen.getByLabelText("serial console").textContent;

beforeEach(() => {
  localStorage.clear();
  useApp.setState({ maximised: {}, snapshot: null });
});

test("the console pauses", () => {
  show(["a", "b"]);
  render(<ConsoleCard />);
  const pause = screen.getByRole("button", { name: "Pause console" });
  expect(shown()).toBe("a\nb");
  expect(screen.getByText("2 lines")).toBeInTheDocument();
  fireEvent.click(pause);
  expect(pause).toHaveAttribute("aria-pressed", "true");
  show(["b", "c", "d"]);
  expect(shown()).toBe("a\nb");
  fireEvent.click(pause);
  expect(pause).toHaveAttribute("aria-pressed", "false");
  expect(shown()).toBe("b\nc\nd");
});

test("the console follows its end unless paused", () => {
  show(["a"]);
  render(<ConsoleCard />);
  const box = screen.getByLabelText("serial console");
  Object.defineProperty(box, "scrollHeight", { configurable: true, value: 500 });
  show(["a", "b"]);
  expect(box.scrollTop).toBe(500);
  fireEvent.click(screen.getByRole("button", { name: "Pause console" }));
  box.scrollTop = 20;
  show(["a", "b", "c"]);
  expect(box.scrollTop).toBe(20);
});

test("before any line the console waits; it keeps the last 400", () => {
  render(<ConsoleCard />);
  expect(shown()).toBe("waiting for serial data…");
  show(Array.from({ length: 405 }, (_, i) => String(i)));
  expect(shown()!.split("\n")).toHaveLength(400);
  expect(shown()).toMatch(/404$/);
});

test("Raw values opens every sensor's distances side by side", () => {
  useApp.setState({ sheet: null });
  render(<ConsoleCard />);
  fireEvent.click(screen.getByRole("button", { name: "Raw values" }));
  expect(useApp.getState().sheet).toBe("raw");
});
