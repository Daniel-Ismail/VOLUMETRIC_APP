// The colour theme: dark, light, or whatever Windows uses.

import { getCurrentWindow } from "@tauri-apps/api/window";
import { useApp, type ResolvedTheme, type Theme } from "../state/store";

const QUERY = "(prefers-color-scheme: dark)";

/** Sets `data-theme` on the document to the theme in force: "dark" or "light". */
export function applyTheme(theme: Theme, systemDark: boolean): void {
  const dark = theme === "system" ? systemDark : theme === "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

/**
 * Keeps the document's theme and the store's `resolvedTheme` on the theme in force: the
 * setting, or the system's choice while the setting is "system". The document changes first,
 * so whatever follows `resolvedTheme` reads the new colours. Returns the function that stops it.
 */
export function followTheme(): () => void {
  let systemDark = systemIsDark();
  function apply() {
    const theme = useApp.getState().theme;
    applyTheme(theme, systemDark);
    const resolved: ResolvedTheme = (theme === "system" ? systemDark : theme === "dark") ? "dark" : "light";
    if (useApp.getState().resolvedTheme !== resolved) useApp.setState({ resolvedTheme: resolved });
  }
  apply();
  const stopStore = useApp.subscribe((state, prev) => {
    if (state.theme !== prev.theme) apply();
  });
  const stopSystem = watchSystemTheme((dark) => {
    systemDark = dark;
    apply();
  });
  return () => {
    stopStore();
    stopSystem();
  };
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
  ok: "#12a150",
  warn: "#e08600",
  bad: "#d6363c",
} as const;

/** The theme colours of styles/tailwind.css, for both themes. */
const TOKENS = {
  dark: { bg: "#0b1622", panel: "#122233", raised: "#1a2d41", ink: "#e6edf5", muted: "#8a9bb0", line: "#26384a" },
  light: { bg: "#ffffff", panel: "#f5f8fb", raised: "#ffffff", ink: "#0b1f33", muted: "#6b7a90", line: "#d9e1ea" },
} as const;

export type ThemeToken = keyof (typeof TOKENS)["dark"];

/**
 * A colour of the theme in force, for drawings that cannot take a class (canvas, WebGL): the
 * value of its custom property on the document, else the value tailwind.css gives it in the
 * theme the document carries.
 */
export function themeColour(token: ThemeToken): string {
  const root = document.documentElement;
  const v = getComputedStyle(root).getPropertyValue(`--ms-${token}`).trim();
  return v || TOKENS[root.dataset.theme === "light" ? "light" : "dark"][token];
}
