import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useApp, type DialogSpec } from "../state/store";
import { Dialog } from "./Dialog";
import { Sheet } from "./Sheet";

function ask(onConfirm: DialogSpec["onConfirm"], tone: DialogSpec["tone"] = "bad") {
  act(() =>
    useApp.getState().confirm({ title: "Reset the total", text: "It starts again from zero.", action: "Reset total", tone, onConfirm }),
  );
}

beforeEach(() => {
  useApp.setState({ dialog: null, toasts: [] });
});

test("a dialog runs its action once", async () => {
  render(<Dialog />);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  let answer = () => {};
  const onConfirm = vi.fn(() => new Promise<void>((resolve) => (answer = resolve)));
  ask(onConfirm);

  const dialog = screen.getByRole("alertdialog", { name: "Reset the total" });
  expect(dialog).toHaveAccessibleDescription("It starts again from zero.");
  const action = screen.getByRole("button", { name: "Reset total" });
  expect(action).toHaveClass("text-bad");
  fireEvent.click(action);
  fireEvent.click(action);
  expect(onConfirm).toHaveBeenCalledTimes(1);
  // It stays until the action has answered.
  expect(dialog).toBeInTheDocument();
  await act(async () => answer());
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("Cancel closes it without running the action", () => {
  render(<Dialog />);
  const onConfirm = vi.fn();
  ask(onConfirm, "accent");
  const cancel = screen.getByRole("button", { name: "Cancel" });
  expect(document.activeElement).toBe(cancel);
  fireEvent.click(cancel);
  expect(useApp.getState().dialog).toBeNull();
  expect(onConfirm).not.toHaveBeenCalled();
});

test("an action that fails is told and the dialog closes", async () => {
  render(<Dialog />);
  ask(() => Promise.reject("the total could not be reset"));
  fireEvent.click(screen.getByRole("button", { name: "Reset total" }));
  await waitFor(() => expect(useApp.getState().dialog).toBeNull());
  expect(useApp.getState().toasts.map((t) => [t.text, t.tone])).toEqual([["the total could not be reset", "bad"]]);
});

test("a dialog asked for by the action of the one before stays", async () => {
  render(<Dialog />);
  ask(() => useApp.getState().confirm({ title: "Second", text: "", action: "Go", tone: "accent", onConfirm() {} }));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Reset total" })));
  expect(screen.getByRole("alertdialog", { name: "Second" })).toBeInTheDocument();
  // As every question, it starts on the button that does nothing.
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
});

test("the focus stays in the dialog when it is clicked and while its action runs", async () => {
  render(<Dialog />);
  let answer = () => {};
  ask(() => new Promise<void>((resolve) => (answer = resolve)));
  const dialog = screen.getByRole("alertdialog");
  // A click on the text gives the focus to the dialog itself, one beside it leaves the focus alone.
  expect(dialog).toHaveAttribute("tabindex", "-1");
  expect(fireEvent.mouseDown(screen.getByText("It starts again from zero."))).toBe(true);
  expect(fireEvent.mouseDown(dialog.parentElement!)).toBe(false);

  const action = screen.getByRole("button", { name: "Reset total" });
  action.focus();
  fireEvent.click(action);
  expect(action).toBeDisabled();
  expect(document.activeElement).toBe(dialog);
  await act(async () => answer());
});

test("a sheet that closes under a dialog leaves the focus in the dialog", () => {
  render(
    <>
      <button type="button">opener</button>
      <Sheet id="export" title="Export" />
      <Dialog />
    </>,
  );
  screen.getByRole("button", { name: "opener" }).focus();
  act(() => useApp.getState().openSheet("export"));
  ask(vi.fn());
  act(() => useApp.getState().closeSheet());
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
});
