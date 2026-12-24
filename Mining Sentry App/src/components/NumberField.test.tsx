import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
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
  expect(onCommit).toHaveBeenCalledWith(7, false);
});

test("typing reports the text, Escape that nothing is typed", () => {
  const { box, onText, onCommit } = field();
  fireEvent.change(box, { target: { value: "8" } });
  fireEvent.keyDown(box, { key: "Escape" });

  expect(onText.mock.calls).toEqual([["8"], [null]]);
  expect(box.value).toBe("5");
  expect(onCommit).not.toHaveBeenCalled();
});

/** A field whose commits wait: each takes effect when `answer` lets the oldest one in. */
function slowField() {
  const held: (() => void)[] = [];
  const sent: [number | null, boolean][] = [];
  function Host() {
    const [value, setValue] = useState<number | null>(80);
    return (
      <NumberField
        aria-label="value"
        value={value}
        onCommit={(v, waiting) => {
          sent.push([v, waiting]);
          return new Promise<void>((resolve) => held.push(() => (setValue(v), resolve())));
        }}
      />
    );
  }
  render(<Host />);
  const box = screen.getByLabelText("value") as HTMLInputElement;
  const type = (text: string) => fireEvent.change(box, { target: { value: text } });
  const enter = (text: string) => (type(text), fireEvent.keyDown(box, { key: "Enter" }));
  return { box, sent, type, enter, answer: () => act(async () => held.shift()!()) };
}

test("the stored value typed again while another is on its way is sent", async () => {
  const { box, sent, enter, answer } = slowField();
  enter("85");
  // The same text again, on ENTER or on leaving the field, is not sent twice.
  fireEvent.blur(box);
  enter("80");
  expect(sent).toEqual([[85, false], [80, true]]);
  await answer();
  // The first answer does not show through.
  expect(box.value).toBe("80");
  await answer();
  expect(box.value).toBe("80");
});

test("a text being typed when the answer to an earlier one arrives is kept", async () => {
  const { box, sent, enter, type, answer } = slowField();
  enter("85");
  type("9");
  await answer();
  expect(box.value).toBe("9");
  type("90");
  fireEvent.blur(box);
  await answer();
  expect(sent).toEqual([[85, false], [90, false]]);
  expect(box.value).toBe("90");
});

test("a new revision shows the value in force in place of what is typed", () => {
  const { rerender } = render(<NumberField aria-label="value" value={5} onCommit={vi.fn()} revision={0} />);
  const box = screen.getByLabelText("value") as HTMLInputElement;
  fireEvent.change(box, { target: { value: "8" } });
  rerender(<NumberField aria-label="value" value={6} onCommit={vi.fn()} revision={0} />);
  expect(box.value).toBe("8");
  rerender(<NumberField aria-label="value" value={6} onCommit={vi.fn()} revision={1} />);
  expect(box.value).toBe("6");
});
