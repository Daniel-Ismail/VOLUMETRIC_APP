import { render, screen } from "@testing-library/react";
import { useApp } from "../state/store";
import { fixtureSnapshot } from "./testing";
import View3D from "./View3D";

test("shows the webgl message", () => {
  useApp.setState({ snapshot: fixtureSnapshot() });
  render(<View3D />);
  expect(screen.getByText("THE 3D VIEW NEEDS WEBGL 2")).toBeInTheDocument();
});
