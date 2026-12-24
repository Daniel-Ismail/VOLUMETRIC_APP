import { fireEvent, render, screen } from "@testing-library/react";
import { useApp } from "../state/store";
import { Card } from "./Card";

test.each([
  ["warn", "border-warn/60"],
  ["bad", "border-bad/60"],
] as const)("a %s warning gives the card a border of its tone", (tone, border) => {
  render(<Card title="TRACKING" warning={{ text: "BELT WANDER", tone }} />);
  const card = screen.getByRole("region", { name: "TRACKING" });
  expect(card.className).toContain(border);
  expect(card.className).not.toContain(tone === "warn" ? "border-bad" : "border-warn");
  expect(card.className).not.toContain("border-line");
});

test("a card with no warning, or a warning of another tone, keeps the line border", () => {
  const { rerender } = render(<Card title="TRACKING" />);
  expect(screen.getByRole("region", { name: "TRACKING" }).className).toContain("border-line");
  rerender(<Card title="TRACKING" warning={{ text: "NOTE", tone: "accent" }} />);
  const card = screen.getByRole("region", { name: "TRACKING" });
  expect(card.className).toContain("border-line");
  expect(card.className).not.toMatch(/border-(bad|warn)/);
});

test("maximise and restore", () => {
  localStorage.clear();
  useApp.setState({ maximised: {} });
  render(
    <>
      <Card id="a" page="live" title="A">first</Card>
      <Card id="b" page="live" title="B">second</Card>
      <Card id="a" page="data" title="C">other page</Card>
    </>,
  );
  const card = (name: string) => screen.getByRole("region", { name });
  const [a, b, c] = [card("A"), card("B"), card("C")];
  fireEvent.click(screen.getByRole("button", { name: "Maximise A" }));
  expect(useApp.getState().maximised).toEqual({ live: "a" });
  expect(a).toHaveAttribute("data-maximised");
  expect(b).toHaveClass("hidden");
  expect(b).not.toHaveAttribute("data-maximised");
  // The maximised card of one page says nothing about another page's cards.
  expect(c).not.toHaveClass("hidden");
  expect(c).not.toHaveAttribute("data-maximised");

  fireEvent.click(screen.getByRole("button", { name: "Restore" }));
  expect(useApp.getState().maximised).toEqual({});
  for (const el of [a, b]) {
    expect(el).not.toHaveClass("hidden");
    expect(el).not.toHaveAttribute("data-maximised");
  }
});

test("a card inside a panel has no maximise button", () => {
  render(<Card title="TRACKING" subtitle="last hour" actions={<button type="button">go</button>} />);
  expect(screen.getByText("last hour")).toBeInTheDocument();
  expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["go"]);
});
