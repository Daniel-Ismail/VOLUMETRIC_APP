import { readFileSync } from "node:fs";
import { join } from "node:path";
import { applyTheme, themeColour, TOKENS, type ThemeToken } from "./theme";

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

test("every token exists in both themes and in the stylesheet", () => {
  const css = readFileSync(join(__dirname, "..", "styles", "tailwind.css"), "utf8");
  const names = Object.keys(TOKENS.light) as ThemeToken[];
  expect(Object.keys(TOKENS.dark)).toEqual(names);
  for (const t of names) {
    expect(TOKENS.light[t]).toMatch(/^#[0-9a-f]{6}$/);
    expect(TOKENS.dark[t]).toMatch(/^#[0-9a-f]{6}$/);
    // The dark block comes first in the stylesheet.
    const values = [...css.matchAll(new RegExp(`--ms-${t}: (.*);`, "g"))].map((m) => m[1]);
    expect(values, t).toEqual([TOKENS.dark[t], TOKENS.light[t]]);
    expect(css).toContain(`--color-${t}: var(--ms-${t});`);
  }
});

test("themeColour reads the document's property first, always as #rrggbb", () => {
  const root = document.documentElement;
  try {
    root.dataset.theme = "light";
    expect(themeColour("accent")).toBe(TOKENS.light.accent);
    root.dataset.theme = "dark";
    expect(themeColour("accent")).toBe(TOKENS.dark.accent);
    // The build shortens "#ffffff" to "#fff".
    root.style.setProperty("--ms-surface", "#fff");
    expect(themeColour("surface")).toBe("#ffffff");
  } finally {
    root.style.removeProperty("--ms-surface");
  }
});
