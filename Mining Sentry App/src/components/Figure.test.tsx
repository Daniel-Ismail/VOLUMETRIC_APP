import { render, screen, within } from "@testing-library/react";
import { Figure } from "./Figure";
import { Sparkline } from "./Sparkline";

test("a figure names its group and shows value, unit, qualifier and warning", () => {
  const { container } = render(
    <Figure
      caption="Flow"
      qualifier="last 3 s"
      value="42.7"
      unit="m³/h"
      spark={[1, 2, 3]}
      warning={{ text: "BELT SPEED NOT SET", tone: "warn" }}
      action={<button type="button">go</button>}
    >
      more
    </Figure>,
  );
  const group = within(screen.getByRole("group", { name: "Flow" }));
  for (const text of ["last 3 s", "42.7", "m³/h", "more"]) expect(group.getByText(text)).toBeInTheDocument();
  expect(group.getByRole("button", { name: "go" })).toBeInTheDocument();
  expect(group.getByRole("status")).toHaveTextContent("BELT SPEED NOT SET");
  expect(group.getByRole("status")).toHaveClass("text-warn");
  expect(container.querySelectorAll("polyline")).toHaveLength(1);
});

test("a figure without a warning or a trend shows neither", () => {
  const { container } = render(<Figure caption="Belt speed" value="—" spark={null} warning={null} />);
  expect(screen.queryByRole("status")).toBeNull();
  expect(container.querySelector("svg")).toBeNull();
});

test("a figure's second line stands muted between the value and the trend", () => {
  const { container, rerender } = render(<Figure caption="Flow" value="42.7" sub="68.3 t/h" spark={[1, 2]} />);
  const sub = screen.getByText("68.3 t/h");
  expect(sub).toHaveClass("text-sm", "text-muted");
  expect(screen.getByText("42.7").compareDocumentPosition(sub)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(sub.compareDocumentPosition(container.querySelector("svg")!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  rerender(<Figure caption="Flow" value="42.7" spark={[1, 2]} />);
  expect(container.querySelector("p")).toBeNull();
});

test("a figure without a value of its own shows what stands in it", () => {
  const { container } = render(<Figure caption="Height">rows</Figure>);
  expect(screen.getByRole("group", { name: "Height" })).toHaveTextContent("Heightrows");
  expect(container.querySelector(".num")).toBeNull();
});

test("a sparkline draws one polyline per run of finite values", () => {
  const { container, rerender } = render(<Sparkline values={[1, 2, Number.NaN, 3, 4]} colour="red" />);
  const lines = [...container.querySelectorAll("polyline")];
  expect(lines).toHaveLength(2);
  expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  // Left to right over the whole width, the highest value on top.
  const points = lines.flatMap((l) => l.getAttribute("points")!.split(" ").map((p) => p.split(",").map(Number)));
  expect(points.map(([x]) => x)).toEqual([0, 25, 75, 100]);
  const ys = points.map(([, y]) => y);
  expect(ys).toEqual([...ys].sort((a, b) => b - a));
  expect(ys.every((y) => y >= 0 && y <= 36)).toBe(true);

  rerender(<Sparkline values={new Float32Array(5).fill(Number.NaN)} colour="red" />);
  expect(container.querySelectorAll("polyline")).toHaveLength(0);
  expect(container.querySelector("path")).toBeNull();
});

test("a sample alone between two gaps is a dot, and a single one stands at the right edge", () => {
  const { container, rerender } = render(<Sparkline values={[1, 1, Number.NaN, 1, Number.NaN, 1, 1]} colour="red" />);
  const dots = () => [...container.querySelectorAll("path")].map((p) => p.getAttribute("d"));
  expect(container.querySelectorAll("polyline")).toHaveLength(2);
  expect(dots()).toEqual(["M50,18h0", "M100,18h0"]);
  // The latest value stands where the trend ends.
  rerender(<Sparkline values={[7]} colour="red" />);
  expect(container.querySelectorAll("polyline")).toHaveLength(0);
  expect(dots()).toEqual(["M100,18h0"]);
});

test("a sparkline of one value lies in the middle", () => {
  const { container } = render(<Sparkline values={[7, 7, 7]} colour="red" />);
  expect(container.querySelector("polyline")).toHaveAttribute("points", "0,18 50,18 100,18");
});

test("a compact figure has no box of its own", () => {
  const { rerender } = render(<Figure caption="Total" value="12.6" />);
  expect(screen.getByRole("group", { name: "Total" })).toHaveClass("border", "bg-surface");
  rerender(<Figure compact caption="Total" value="12.6" />);
  expect(screen.getByRole("group", { name: "Total" })).not.toHaveClass("border");
  expect(screen.getByText("12.6")).toHaveClass("text-lg");
});

test("a warning takes the place of the trend, whatever the height of the window", () => {
  const figure = (warning: { text: string; tone: "warn" } | null) => (
    <Figure caption="Flow" value="—" spark={[1, 2]} warning={warning} />
  );
  const { container, rerender } = render(figure({ text: "BELT SPEED NOT SET", tone: "warn" }));
  expect(container.querySelector("svg")).toHaveClass("hidden");
  rerender(figure(null));
  expect(container.querySelector("svg")).not.toHaveClass("hidden");
});

test("a compact figure is drawn smaller in a narrow window, so that its unit and the next one keep their room", () => {
  render(<Figure compact caption="Belt speed" value="936000" unit="mm/h" />);
  expect(screen.getByText("936000")).toHaveClass("narrow:text-md");
});
