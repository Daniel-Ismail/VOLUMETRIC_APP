import { act, fireEvent, render, screen } from "@testing-library/react";
import { useApp } from "../state/store";
import { Sheet } from "./Sheet";

beforeEach(() => {
  useApp.setState({ sheet: null });
});

function mount() {
  render(
    <>
      <button type="button" onClick={() => useApp.getState().openSheet("export")}>open</button>
      <Sheet id="export" title="Export">
        <input aria-label="field" />
        <button type="button">last</button>
      </Sheet>
      <Sheet id="connection" title="Connection">ports</Sheet>
    </>,
  );
  const opener = screen.getByRole("button", { name: "open" });
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

test("a sheet opens by id and closes on Escape", () => {
  const opener = mount();
  const sheet = screen.getByRole("dialog", { name: "Export" });
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  // The focus moves in and, when the sheet closes, back.
  expect(sheet).toContainElement(document.activeElement as HTMLElement);
  // Escape in a field is the field's.
  fireEvent.keyDown(screen.getByLabelText("field"), { key: "Escape" });
  expect(useApp.getState().sheet).toBe("export");

  const outside = vi.fn();
  document.addEventListener("keydown", outside);
  fireEvent.keyDown(sheet, { key: "Escape" });
  document.removeEventListener("keydown", outside);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(useApp.getState().sheet).toBeNull();
  expect(document.activeElement).toBe(opener);
  // One press closes one thing: the window's keys do not see it again.
  expect(outside).not.toHaveBeenCalled();
});

test("the Close button and a click beside the sheet close it", () => {
  mount();
  fireEvent.click(screen.getByRole("dialog"));
  expect(useApp.getState().sheet).toBe("export");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(useApp.getState().sheet).toBeNull();
  act(() => useApp.getState().openSheet("export"));
  fireEvent.click(screen.getByTestId("sheet-dim"));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("Escape on a list of choices closes the sheet, a held one does not", () => {
  render(
    <Sheet id="connection" title="Connection">
      <select aria-label="port"><option>COM3</option></select>
    </Sheet>,
  );
  act(() => useApp.getState().openSheet("connection"));
  const list = screen.getByLabelText("port");
  // Held down since it closed the dialog that lay over the sheet.
  fireEvent.keyDown(list, { key: "Escape", repeat: true });
  expect(useApp.getState().sheet).toBe("connection");
  fireEvent.keyDown(list, { key: "Escape" });
  expect(useApp.getState().sheet).toBeNull();
});

test("Tab stays inside the sheet", () => {
  mount();
  const close = screen.getByRole("button", { name: "Close" });
  const last = screen.getByRole("button", { name: "last" });
  last.focus();
  fireEvent.keyDown(last, { key: "Tab" });
  expect(document.activeElement).toBe(close);
  fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
  expect(document.activeElement).toBe(last);
});
