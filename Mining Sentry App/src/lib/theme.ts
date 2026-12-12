// The colour theme: dark, light, or whatever Windows uses.

import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Theme } from "../state/store";

const QUERY = "(prefers-color-scheme: dark)";

/** Sets `data-theme` on the document to the theme in force: "dark" or "light". */
export function applyTheme(theme: Theme, systemDark: boolean): void {
  const dark = theme === "system" ? systemDark : theme === "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

/** Whether the system asks for dark colours now (dark when it cannot tell). */
export function systemIsDark(): boolean {
  return typeof matchMedia === "function" ? matchMedia(QUERY).matches : true;
}

/**
 * Calls `cb` with the system's choice whenever it changes, from the colour-scheme query and,
 * inside the app, from the window's theme event. Returns the function that stops it.
 */
export function watchSystemTheme(cb: (dark: boolean) => void): () => void {
  const stops: (() => void)[] = [];
  if (typeof matchMedia === "function") {
    const mq = matchMedia(QUERY);
    const onChange = (e: MediaQueryListEvent) => cb(e.matches);
    mq.addEventListener("change", onChange);
    stops.push(() => mq.removeEventListener("change", onChange));
  }
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    let stopped = false;
    getCurrentWindow()
      .onThemeChanged(({ payload }) => cb(payload === "dark"))
      .then((unlisten) => {
        if (stopped) unlisten();
        else stops.push(unlisten);
      })
      .catch(() => {});
    stops.push(() => {
      stopped = true;
    });
  }
  return () => {
    for (const stop of stops.splice(0)) stop();
  };
}

/** The colours that are the same in both themes, as styles/tailwind.css defines them. */
export const SIGNAL_COLOURS = {
  accent: "#0091d5",
  bad: "#d6363c",
} as const;

/** The theme colours of styles/tailwind.css, as the dark theme sets them. */
const DARK_TOKENS = {
  bg: "#0b1622",
  panel: "#122233",
  raised: "#1a2d41",
  ink: "#e6edf5",
  muted: "#8a9bb0",
  line: "#26384a",
} as const;

export type ThemeToken = keyof typeof DARK_TOKENS;

/**
 * A colour of the theme in force, for drawings that cannot take a class (canvas, WebGL):
 * the value of its custom property on the document, the dark one when none is set.
 */
export function themeColour(token: ThemeToken): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(`--ms-${token}`).trim();
  return v || DARK_TOKENS[token];
}
