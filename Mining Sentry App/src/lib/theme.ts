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

/** The names of the theme's colours, as styles/tailwind.css has them after `--ms-`. */
export type ThemeToken =
  | "bg"
  | "surface"
  | "chrome"
  | "line"
  | "line-soft"
  | "control"
  | "control-line"
  | "ink"
  | "ink-2"
  | "muted"
  | "accent"
  | "accent-strong"
  | "accent-strong-ink"
  | "accent-soft"
  | "ok"
  | "ok-face"
  | "warn"
  | "warn-face"
  | "bad"
  | "bad-face"
  | "badge"
  | "badge-ink"
  | "brand"
  | "console"
  | "console-ink"
  | "s1"
  | "s2"
  | "s3"
  | "s4"
  | "s5"
  | "scene-top"
  | "scene-bottom";

/** The theme colours of styles/tailwind.css, for both themes, each written "#rrggbb". */
export const TOKENS: Readonly<Record<ResolvedTheme, Readonly<Record<ThemeToken, string>>>> = {
  light: {
    bg: "#eef1f5",
    surface: "#ffffff",
    chrome: "#ffffff",
    line: "#d9dfe7",
    "line-soft": "#e6eaf0",
    control: "#ffffff",
    "control-line": "#c9d2de",
    ink: "#1c2430",
    "ink-2": "#3b4656",
    muted: "#5f6a7a",
    accent: "#1f5fbf",
    "accent-strong": "#1f5fbf",
    "accent-strong-ink": "#ffffff",
    "accent-soft": "#e9f0fb",
    ok: "#1e7a45",
    "ok-face": "#e3f2e8",
    warn: "#9a5b00",
    "warn-face": "#fff3dc",
    bad: "#b3261e",
    "bad-face": "#fde7e5",
    badge: "#f0962b",
    "badge-ink": "#1c2430",
    brand: "#ffcd11",
    console: "#0b1f33",
    "console-ink": "#7fe3f0",
    s1: "#6b4fe0",
    s2: "#0d7a7a",
    s3: "#c92c77",
    s4: "#0b63f4",
    s5: "#996206",
    "scene-top": "#f7f9fc",
    "scene-bottom": "#e6ecf4",
  },
  dark: {
    bg: "#0f141b",
    surface: "#171d26",
    chrome: "#121820",
    line: "#27303c",
    "line-soft": "#222a35",
    control: "#1f2733",
    "control-line": "#3a4556",
    ink: "#e8eef6",
    "ink-2": "#b7c1cd",
    muted: "#94a1b2",
    accent: "#6fa8ff",
    "accent-strong": "#4f8fe8",
    "accent-strong-ink": "#0b111b",
    "accent-soft": "#1c2a40",
    ok: "#7fe0a8",
    "ok-face": "#163026",
    warn: "#ffd27a",
    "warn-face": "#3a2a10",
    bad: "#ff8a80",
    "bad-face": "#3a1612",
    badge: "#f0962b",
    "badge-ink": "#0b111b",
    brand: "#ffcd11",
    console: "#0b1f33",
    "console-ink": "#7fe3f0",
    s1: "#9b8cff",
    s2: "#2cc7c7",
    s3: "#ff6fb5",
    s4: "#7fb0ff",
    s5: "#ffc14d",
    "scene-top": "#151c27",
    "scene-bottom": "#0d1219",
  },
};

/**
 * A colour of the theme in force as "#rrggbb", for drawings that cannot take a class (canvas,
 * WebGL): the value of its custom property on the document, else the value of `TOKENS` in the
 * theme the document carries. The built stylesheet shortens "#ffffff" to "#fff"; it is
 * written out again here.
 */
export function themeColour(token: ThemeToken): string {
  const root = document.documentElement;
  const v = getComputedStyle(root).getPropertyValue(`--ms-${token}`).trim();
  if (/^#[0-9a-f]{3}$/i.test(v)) return `#${[...v.substring(1)].map((c) => c + c).join("")}`;
  return v || TOKENS[root.dataset.theme === "light" ? "light" : "dark"][token];
}
