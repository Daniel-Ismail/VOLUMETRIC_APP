import { render, screen } from "@testing-library/react";
import type { DashboardData } from "../../backend/types";
import { Gauge } from "./Gauge";

const OK: DashboardData["gauge"] = {
  offset: -17,
  pp: 16,
  lim: 50,
  reach: 75,
  state: "ok",
  marker_tone: "ok",
  band_tone: "accent",
  text: "tracking OK  ·  −17 mm left  ·  swing ±8 mm",
  tone: "ok",
};

test("the marker and the swing band show only with a load on the belt", () => {
  const { container, rerender } = render(<Gauge gauge={OK} />);
  expect(container.querySelector('[data-part="marker"]')).not.toBeNull();
  expect(container.querySelector('[data-part="swing"]')).not.toBeNull();

  rerender(
    <Gauge gauge={{ ...OK, offset: null, pp: 0, state: "none", text: "no load on the belt", tone: "muted" }} />,
  );

  expect(container.querySelector('[data-part="marker"]')).toBeNull();
  expect(container.querySelector('[data-part="swing"]')).toBeNull();
  expect(container).toHaveTextContent("no load on the belt");
  expect(container.querySelectorAll('[data-part="limit"]')).toHaveLength(2);
});

test("the compact gauge is the strip alone", () => {
  const { container } = render(<Gauge gauge={OK} label="Belt tracking" compact />);
  expect(screen.getByRole("img", { name: "Belt tracking" })).toBeInTheDocument();
  expect(container.querySelector('[data-part="marker"]')).not.toBeNull();
  expect(container.querySelector('[data-part="swing"]')).not.toBeNull();
  expect(container.querySelectorAll('[data-part="limit"]')).toHaveLength(2);
  expect(container).toHaveTextContent(/^$/);
});
