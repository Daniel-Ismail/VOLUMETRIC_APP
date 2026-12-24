import { fireEvent, render, screen } from "@testing-library/react";
import { fixtureSnapshot, mockSettings } from "../../panels/testing";
import { useApp } from "../../state/store";
import { LivePage } from "./LivePage";

beforeAll(async () => {
  await import("../../panels/View3D");
}, 30_000);

const CARDS = ["Belt in 3D", "From above", "Profile across the belt", "Sensors", "Recent"];

test("a maximised card hides the figures and the other cards; nothing can be closed", async () => {
  localStorage.clear();
  useApp.setState({ page: "live", maximised: {}, snapshot: fixtureSnapshot() });
  useApp.getState().setSettings(await mockSettings());
  render(<LivePage />);
  await screen.findByText("THE 3D VIEW NEEDS WEBGL 2");

  const cards = CARDS.map((name) => screen.getByRole("region", { name }));
  const strip = screen.getByRole("group", { name: "Flow" }).closest(".col-span-full")!;
  expect(strip).not.toHaveClass("hidden");
  expect(screen.queryByRole("button", { name: /close/i })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Maximise From above" }));
  expect(useApp.getState().maximised.live).toBe("topview");
  expect(strip).toHaveClass("hidden");
  expect(cards.map((c) => c.classList.contains("hidden"))).toEqual([true, false, true, true, true]);

  fireEvent.click(screen.getByRole("button", { name: "Restore" }));
  expect(strip).not.toHaveClass("hidden");
  expect(cards.every((c) => !c.classList.contains("hidden"))).toBe(true);
});
