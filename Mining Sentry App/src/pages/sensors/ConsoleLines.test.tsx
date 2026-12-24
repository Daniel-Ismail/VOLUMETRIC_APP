import { fireEvent, render, screen } from "@testing-library/react";
import { ConsoleLines } from "./ConsoleLines";

test("new lines scroll to the end, but not away from lines scrolled back to", () => {
  const { rerender } = render(<ConsoleLines label="log" lines={["a"]} />);
  const box = screen.getByRole("log");
  let height = 500;
  Object.defineProperty(box, "clientHeight", { value: 100 });
  Object.defineProperty(box, "scrollHeight", { get: () => height });
  const add = (line: string) => {
    height += 20;
    rerender(<ConsoleLines label="log" lines={["a", line]} />);
  };
  const scroll = (to: number) => {
    box.scrollTop = to;
    fireEvent.scroll(box);
  };
  add("b");
  expect(box.scrollTop).toBe(520);
  scroll(200);
  add("c");
  expect(box.scrollTop).toBe(200);
  // Back at the end it follows again.
  scroll(height - 100);
  add("d");
  expect(box.scrollTop).toBe(560);
});
