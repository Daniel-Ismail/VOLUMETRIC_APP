import { act, fireEvent, render, screen } from "@testing-library/react";
import { Menu, MenuItem } from "./Menu";

function open(name = "View") {
  const button = screen.getByRole("button", { name });
  fireEvent.click(button);
  return button;
}

function setup(onSelect = vi.fn()) {
  const onKey = vi.fn();
  document.addEventListener("keydown", onKey);
  onTestFinished(() => document.removeEventListener("keydown", onKey));
  render(
    <>
      <Menu label="View">
        <MenuItem onSelect={onSelect} checked>One</MenuItem>
        <MenuItem onSelect={() => {}} checked={false}>Two</MenuItem>
        <MenuItem onSelect={() => {}}>Three</MenuItem>
        <input aria-label="field" />
        <button type="button">inside</button>
      </Menu>
      <p>outside</p>
    </>,
  );
  return { onSelect, onKey };
}

test("the button opens the menu and closes it again", () => {
  setup();
  expect(screen.queryByRole("menu")).toBeNull();
  const button = open();
  expect(button).toHaveAttribute("aria-haspopup", "menu");
  expect(button).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("menu", { name: "View" })).toHaveFocus();
  fireEvent.click(button);
  expect(screen.queryByRole("menu")).toBeNull();
  expect(button).toHaveAttribute("aria-expanded", "false");
});

test("Escape closes it, gives the focus back and goes no further", () => {
  const { onKey } = setup();
  const button = open();
  screen.getByLabelText("field").focus();
  fireEvent.keyDown(screen.getByLabelText("field"), { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(button).toHaveFocus();
  expect(onKey).not.toHaveBeenCalled();
  // Closed, Escape is the window's again.
  fireEvent.keyDown(button, { key: "Escape" });
  expect(onKey).toHaveBeenCalledTimes(1);
});

test("a click outside closes it, one inside does not", () => {
  setup();
  open();
  fireEvent.click(screen.getByRole("button", { name: "inside" }));
  expect(screen.getByRole("menu")).toBeInTheDocument();
  fireEvent.click(screen.getByText("outside"));
  expect(screen.queryByRole("menu")).toBeNull();
});

test("a selection acts, closes the menu and gives the focus back", () => {
  const { onSelect } = setup();
  const button = open();
  expect(screen.getByRole("menuitemcheckbox", { name: "One" })).toHaveAttribute("aria-checked", "true");
  expect(screen.getByRole("menuitemcheckbox", { name: "Two" })).toHaveAttribute("aria-checked", "false");
  expect(screen.getByRole("menuitem", { name: "Three" })).not.toHaveAttribute("aria-checked");
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "One" }));
  expect(onSelect).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("menu")).toBeNull();
  expect(button).toHaveFocus();
});

test("the arrows go round the items, and Space on a button stays in the menu", () => {
  const { onKey } = setup();
  open();
  const press = (key: string) => act(() => void fireEvent.keyDown(document.activeElement!, { key }));
  press("ArrowDown");
  expect(screen.getByRole("menuitemcheckbox", { name: "One" })).toHaveFocus();
  press("ArrowUp");
  expect(screen.getByRole("menuitem", { name: "Three" })).toHaveFocus();
  press("ArrowDown");
  expect(screen.getByRole("menuitemcheckbox", { name: "One" })).toHaveFocus();
  onKey.mockClear();
  press(" ");
  expect(onKey).not.toHaveBeenCalled();
});

test("a menu with an icon is named by its label", () => {
  render(<Menu label="Speed settings" icon={<svg data-testid="icon" />}>x</Menu>);
  const button = screen.getByRole("button", { name: "Speed settings" });
  expect(button).toContainElement(screen.getByTestId("icon"));
  expect(button).not.toHaveTextContent("Speed settings");
});
