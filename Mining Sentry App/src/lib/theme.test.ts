import { applyTheme } from "./theme";

test("applyTheme follows the system only when asked", () => {
  applyTheme("system", true);
  expect(document.documentElement.dataset.theme).toBe("dark");
  applyTheme("system", false);
  expect(document.documentElement.dataset.theme).toBe("light");
  applyTheme("light", true);
  expect(document.documentElement.dataset.theme).toBe("light");
  applyTheme("dark", false);
  expect(document.documentElement.dataset.theme).toBe("dark");
});
