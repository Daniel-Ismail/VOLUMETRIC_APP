import { render, screen, waitFor } from "@testing-library/react";
import App from "./App";
import { useApp } from "./state/store";

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ onThemeChanged: vi.fn(async () => () => {}) }),
}));

test("shows the product name", async () => {
  render(<App />);
  expect(screen.getByText("MINING SENTRY")).toBeInTheDocument();
  // Let the start-up requests settle inside the test.
  await waitFor(() => expect(useApp.getState().appInfo).not.toBeNull());
  await waitFor(() => expect(useApp.getState().snapshot).not.toBeNull());
});
