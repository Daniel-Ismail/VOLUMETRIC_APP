import { fireEvent, render, screen } from "@testing-library/react";
import { Chip } from "./Chip";

test("a chip shows its text on the face of its tone, and is a button only with an action", () => {
  const onClick = vi.fn();
  const { rerender } = render(<Chip text="OK" tone="ok" title="fine" />);
  expect(screen.getByTitle("fine")).toHaveClass("bg-ok-face", "text-ok");
  expect(screen.queryByRole("button")).toBeNull();
  rerender(<Chip text="Blocked" tone="bad" onClick={onClick} />);
  fireEvent.click(screen.getByRole("button", { name: "Blocked" }));
  expect(onClick).toHaveBeenCalledTimes(1);
});
