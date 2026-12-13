import { fireEvent, render, screen } from "@testing-library/react";
import { NumberField } from "./NumberField";

function field(props: Partial<Parameters<typeof NumberField>[0]> = {}) {
  const onCommit = vi.fn();
  const onText = vi.fn();
  render(
    <>
      <NumberField aria-label="value" value={5} onCommit={onCommit} onText={onText} {...props} />
      <button type="button">elsewhere</button>
    </>,
  );
  return { box: screen.getByLabelText("value") as HTMLInputElement, onCommit, onText };
}

test("leaving the field commits unless commitOnBlur says no", () => {
  const { box, onCommit } = field({
    commitOnBlur: (e) => (e.relatedTarget as HTMLElement | null)?.textContent !== "elsewhere",
  });
  fireEvent.change(box, { target: { value: "7" } });

  fireEvent.blur(box, { relatedTarget: screen.getByRole("button", { name: "elsewhere" }) });
  expect(onCommit).not.toHaveBeenCalled();
  expect(box.value).toBe("7");

  fireEvent.blur(box, { relatedTarget: null });
  expect(onCommit).toHaveBeenCalledWith(7);
});

test("typing and Escape report the text", () => {
  const { box, onText, onCommit } = field();
  fireEvent.change(box, { target: { value: "8" } });
  fireEvent.keyDown(box, { key: "Escape" });

  expect(onText.mock.calls).toEqual([["8"], ["5"]]);
  expect(box.value).toBe("5");
  expect(onCommit).not.toHaveBeenCalled();
});
