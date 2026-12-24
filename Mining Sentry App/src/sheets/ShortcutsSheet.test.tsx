import { render, screen } from "@testing-library/react";
import { KEY_TABLE } from "../lib/keys";
import { useApp } from "../state/store";
import { ShortcutsSheet } from "./ShortcutsSheet";

test("the shortcuts sheet lists every key", () => {
  useApp.setState({ sheet: "shortcuts" });
  render(<ShortcutsSheet />);
  expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toHaveStyle({ width: "480px" });
  const rows = screen.getAllByRole("row").map((r) => [...r.children].map((c) => c.textContent));
  expect(rows).toEqual(KEY_TABLE);
  expect(document.querySelectorAll("kbd")).toHaveLength(KEY_TABLE.length);
  expect(screen.getByText("Press ? any time to open this sheet.")).toBeInTheDocument();
});
