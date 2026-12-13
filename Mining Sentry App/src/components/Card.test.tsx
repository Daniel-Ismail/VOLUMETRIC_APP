import { render, screen } from "@testing-library/react";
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
