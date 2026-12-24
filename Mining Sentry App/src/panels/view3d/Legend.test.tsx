import { render, screen } from "@testing-library/react";
import { Legend } from "./Legend";

test("the legend labels the range", () => {
  const { rerender } = render(<Legend palette="THERMAL" lo={0} hi={800} unit="mm" />);
  const legend = screen.getByLabelText("height legend");
  for (const text of ["800", "400", "0 mm"]) expect(legend).toContainElement(screen.getByText(text));

  rerender(<Legend palette="THERMAL" lo={100} hi={400} unit="cm" />);
  for (const text of ["40.0", "25.0", "10.0 cm"]) expect(screen.getByText(text)).toBeInTheDocument();
});

test("the bar has an edge, so that its ends stand off the scene", () => {
  render(<Legend palette="THERMAL" lo={0} hi={800} unit="mm" />);
  expect(screen.getByLabelText("height legend").lastChild).toHaveClass("border", "border-control-line");
});
