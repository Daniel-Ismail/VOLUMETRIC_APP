import { fireEvent, render, screen } from "@testing-library/react";
import type { DataColumn, DataFilter } from "../../backend/types";
import { FilterPopover } from "./FilterPopover";

function col(patch: Partial<DataColumn>): DataColumn {
  return { key: "peak_mm", title: "Peak", kind: "number", measure: "mm", agg: "max", ...patch };
}

function setup(column: DataColumn, filters: DataFilter[] = [], unit: "mm" | "cm" = "mm") {
  const onApply = vi.fn();
  render(<FilterPopover column={column} filters={filters} unit={unit} tb="h" onApply={onApply} />);
  return onApply;
}

function apply() {
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
}

test("a number takes a minimum and a maximum in the display unit", () => {
  const onApply = setup(col({}), [{ column: "peak_mm", op: "min", value: 100 }], "cm");
  expect(screen.getByLabelText("Min")).toHaveValue("10");
  fireEvent.change(screen.getByLabelText("Min"), { target: { value: "20" } });
  fireEvent.change(screen.getByLabelText("Max"), { target: { value: "30,5" } });
  apply();
  expect(onApply).toHaveBeenCalledWith([
    { column: "peak_mm", op: "min", value: 200 },
    { column: "peak_mm", op: "max", value: 305 },
  ]);
});

test("a text that is no number is not applied", () => {
  const onApply = setup(col({}));
  fireEvent.change(screen.getByLabelText("Min"), { target: { value: "abc" } });
  apply();
  expect(onApply).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Min")).toHaveAttribute("aria-invalid", "true");
});

test("a text is looked for", () => {
  const onApply = setup(col({ key: "text", title: "Text", kind: "text", measure: "none" }));
  fireEvent.change(screen.getByLabelText("Contains"), { target: { value: " tare " } });
  apply();
  expect(onApply).toHaveBeenCalledWith([{ column: "text", op: "contains", value: "tare" }]);
});

test("a flag is picked", () => {
  const onApply = setup(col({ key: "live", title: "Live", kind: "flag", measure: "none" }));
  fireEvent.click(screen.getByLabelText("yes"));
  apply();
  expect(onApply).toHaveBeenLastCalledWith([{ column: "live", op: "in", value: [1] }]);
  fireEvent.click(screen.getByLabelText("no"));
  apply();
  expect(onApply).toHaveBeenLastCalledWith([{ column: "live", op: "in", value: [0, 1] }]);
});

test("the kinds of events are picked", () => {
  const onApply = setup(col({ key: "kind", title: "Kind", kind: "text", measure: "none" }));
  expect(screen.getAllByRole("checkbox")).toHaveLength(7);
  fireEvent.click(screen.getByLabelText("tare"));
  fireEvent.click(screen.getByLabelText("export"));
  apply();
  expect(onApply).toHaveBeenCalledWith([{ column: "kind", op: "in", value: ["tare", "export"] }]);
});

test("a warning key stands for the key of every sensor", () => {
  const key = col({ key: "key", title: "Key", kind: "text", measure: "none" });
  const onApply = setup(key, [{ column: "key", op: "in", value: ["wander"] }]);
  expect(screen.getByLabelText("wander")).toBeChecked();
  fireEvent.click(screen.getByLabelText("wander"));
  fireEvent.click(screen.getByLabelText("dirty"));
  apply();
  const [[[filter]]] = onApply.mock.calls;
  expect(filter).toMatchObject({ column: "key", op: "in" });
  expect(filter.value).toEqual(expect.arrayContaining(["dirty", "dirty:1", "dirty:3"]));
  expect(filter.value).not.toContain("wander");
});

test("Clear takes the filter off", () => {
  const onApply = setup(col({}), [{ column: "peak_mm", op: "min", value: 100 }]);
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(onApply).toHaveBeenCalledWith([]);
});
