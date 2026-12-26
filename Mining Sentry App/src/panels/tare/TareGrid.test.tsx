import { render, screen } from "@testing-library/react";
import type { Unit } from "../../lib/units";
import { TareGrid } from "./TareGrid";

function cell(unit: Unit, width?: number) {
  const { unmount } = render(
    <TareGrid
      k={1} title="S1" right="" res={8} values={new Float32Array(64).fill(796.8)} message="" selected={null}
      unit={unit} panel="#ffffff" cellWidth={width} onPick={() => {}}
    />,
  );
  const button = screen.getByRole("button", { name: "S1 R1 C1" });
  const seen = [button.textContent, button.className.includes("font-sans"), button.className.includes("tracking-")];
  unmount();
  return seen;
}

test("a value keeps all its digits and is set closer where its cell is narrow", () => {
  expect(cell("mm", 26)).toEqual(["797", false, false]);
  expect(cell("cm", 26)).toEqual(["79.7", true, false]);
  expect(cell("in", 26)).toEqual(["31.37", true, true]);
  expect(cell("m", 26)).toEqual(["0.797", true, true]);
  expect(cell("ft", 26)).toEqual(["2.614", true, true]);
  expect(cell("in")).toEqual(["31.37", false, false]);
});
