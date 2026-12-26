// The interface's state: the latest snapshot, the settings, the window's own choices, the
// toasts, and the loop that polls the backend for snapshots.

import { create } from "zustand";
import { decodeSnapshot } from "../backend/decode";
import type { AppInfo, Backend, DashboardData, DataTab, ExportData, Settings, Snapshot, Tone } from "../backend/types";
import type { PageId } from "../shell/pages";
import { loadPageState, savePageState, type PageState } from "../shell/persist";
import { pageWindowOf, type WindowPage } from "../shell/windowParam";

/** At most this many snapshots a second. */
const POLL_HZ = 15;
/** How long a warning's toast stays (ms). */
const WARNING_TOAST_MS = 6000;
/** The belt height until the settings say otherwise (mm). */
const BELT_HEIGHT_MM = 800;

export type Theme = "dark" | "light" | "system";
/** The colours in force: the theme setting with "system" resolved. */
export type ResolvedTheme = "dark" | "light";

/** The span the History page shows. */
export type HistoryRange = DashboardData["range"];

export interface Toast {
  id: number;
  text: string;
  tone: Tone;
  /** When it goes (Date.now() ms). */
  until: number;
}

/** A question before something that cannot be undone. */
export interface DialogSpec {
  title: string;
  text: string;
  /** The name of the action, on its button. */
  action: string;
  tone: "accent" | "bad";
  onConfirm(): void | Promise<unknown>;
}

export interface AppState {
  snapshot: Snapshot | null;
  settings: Settings | null;
  appInfo: AppInfo | null;
  theme: Theme;
  /** The theme in force on the document, written by lib/theme.ts `followTheme`. */
  resolvedTheme: ResolvedTheme;
  toasts: Toast[];
  /** The page this window was opened for; null in the main window. */
  windowPage: WindowPage | null;
  /** The page in view. */
  page: PageId;
  /** The maximised card of each page that has one. */
  maximised: Partial<Record<PageId, string>>;
  /** The tab of the Data page. */
  dataTab: DataTab;
  /** The range of the History page. */
  historyRange: HistoryRange;
  /** The sheet open over the page: "connection", "export", "shortcuts", "raw", "tare-all", "tare-log", "tare-1" ... */
  sheet: string | null;
  /** The period of the export sheet. */
  exportPeriod: ExportData["period"];
  /** An export is being written; the next one waits for its end. Kept while its sheet is closed. */
  exportRunning: boolean;
  /** The names of the files the last successful export wrote, until its sheet closes. */
  lastExport: string[] | null;
  /** Why the last export failed ("report failed: ..."), until the next one starts or its sheet closes. */
  exportError: string | null;
  /** The serial port picked in the list and not connected yet. */
  pickedPort: string | null;
  /** The question open over the page. */
  dialog: DialogSpec | null;
  /** The 3D view shows which zones the sensors cover. */
  coverage: boolean;
  /** The 3D view draws the surface as a wire mesh. */
  mesh: boolean;
  /** The colour range applied to every height colour (mm), written by state/appliedRange.ts. */
  range: [number, number];
  /** Counts the requests to reset the 3D camera. */
  resetViewRequested: number;
  setRange(lo: number, hi: number): void;
  /**
   * Takes a whole settings record (from `settings_get`, a `settings_set` reply or a
   * settings-changed event); the theme follows it.
   */
  setSettings(record: Settings): void;
  /** Merges `patch` into the settings held; nothing while no record has arrived yet. */
  patchSettings(patch: Partial<Settings>): void;
  /** Shows `text` for `ms` milliseconds; returns the toast's id. */
  pushToast(text: string, tone: Tone, ms: number): number;
  dismissToast(id: number): void;
  /** Shows a page; the page is kept between runs, as is the maximised card. */
  setPage(id: PageId): void;
  /** Makes `card` fill its page; null restores the page's cards. */
  setMaximised(page: PageId, card: string | null): void;
  /** Show or hide the coverage and the mesh in the 3D view; both are kept between runs. */
  setCoverage(on: boolean): void;
  setMesh(on: boolean): void;
  setDataTab(tab: DataTab): void;
  setHistoryRange(range: HistoryRange): void;
  openSheet(id: string): void;
  closeSheet(): void;
  confirm(spec: DialogSpec): void;
  closeDialog(): void;
  requestResetView(): void;
}

let nextToastId = 1;

/**
 * The settings and what follows them: the theme. The applied colour range is not among them:
 * it comes from the snapshots (state/appliedRange.ts), as AUTO takes its top from the data.
 */
function followSettings(settings: Settings): Partial<AppState> {
  return { settings, theme: settings.theme };
}

/** Keeps the page state for the next run; that of the main window only, as both share the storage. */
function keepPageState(state: AppState): void {
  if (state.windowPage === null) savePageState(state);
}

/** What this window starts with: the window of a page has no card maximised, whatever the main window keeps. */
function startState(): Pick<AppState, "windowPage" | keyof PageState> {
  const windowPage = pageWindowOf(window.location.search);
  const kept = loadPageState();
  return { windowPage, ...kept, ...(windowPage !== null && { maximised: {} }) };
}

/** What the export sheet tells of its exports before there is one. */
const NO_EXPORT = { lastExport: null, exportError: null } satisfies Partial<AppState>;

export const useApp = create<AppState>()((set, get) => ({
  snapshot: null,
  settings: null,
  appInfo: null,
  theme: "dark",
  resolvedTheme: "dark",
  toasts: [],
  ...startState(),
  dataTab: "seconds",
  historyRange: "day",
  sheet: null,
  exportPeriod: "reset",
  exportRunning: false,
  ...NO_EXPORT,
  pickedPort: null,
  dialog: null,
  range: [0, BELT_HEIGHT_MM],
  resetViewRequested: 0,

  setRange: (lo, hi) => set({ range: [lo, hi] }),
  setSettings: (record) => set(followSettings(record)),
  patchSettings: (patch) => {
    const prev = get().settings;
    if (prev !== null) set(followSettings({ ...prev, ...patch }));
  },
  pushToast: (text, tone, ms) => {
    const id = nextToastId++;
    set({ toasts: [...get().toasts, { id, text, tone, until: Date.now() + ms }] });
    return id;
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  setPage: (id) => {
    set({ page: id });
    keepPageState(get());
  },
  setMaximised: (page, card) => {
    const { [page]: _, ...maximised } = get().maximised;
    set({ maximised: card === null ? maximised : { ...maximised, [page]: card } });
    keepPageState(get());
  },
  setCoverage: (on) => {
    set({ coverage: on });
    keepPageState(get());
  },
  setMesh: (on) => {
    set({ mesh: on });
    keepPageState(get());
  },
  setDataTab: (tab) => set({ dataTab: tab }),
  setHistoryRange: (range) => set({ historyRange: range }),
  // Another sheet closes the one before it.
  openSheet: (id) => set(id === get().sheet ? {} : { sheet: id, ...NO_EXPORT }),
  closeSheet: () => set({ sheet: null, ...NO_EXPORT }),
  confirm: (spec) => set({ dialog: spec }),
  closeDialog: () => set({ dialog: null }),
  requestResetView: () => set({ resetViewRequested: get().resetViewRequested + 1 }),
}));

/**
 * Stores `next` and toasts every warning whose key was not in force in the snapshot before,
 * with its text as published and its tone when that is warn or bad, else warn.
 */
function takeSnapshot(next: Snapshot) {
  const app = useApp.getState();
  const before = new Set((app.snapshot?.warnings.active ?? []).map((w) => w.key));
  useApp.setState({ snapshot: next });
  for (const w of next.warnings.active) {
    if (before.has(w.key)) continue;
    const tone = w.tone === "warn" || w.tone === "bad" ? w.tone : "warn";
    app.pushToast(w.text, tone, WARNING_TOAST_MS);
  }
}

let stopCurrent: (() => void) | null = null;

/**
 * Polls `b` for snapshots at most 15 times a second (on animation frames where the window has
 * them) and stores each new one. Returns the function that stops it; a second call stops the
 * first loop.
 */
export function startPolling(b: Backend): () => void {
  stopPolling();
  const minGap = 1000 / POLL_HZ;
  const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : null;
  let running = true;
  let busy = false;
  let lastAsk = -Infinity;
  let handle: number | ReturnType<typeof setTimeout> | null = null;

  async function poll() {
    busy = true;
    try {
      const since = useApp.getState().snapshot?.seq ?? 0;
      const bytes = await b.snapshot(since);
      const next = bytes ? decodeSnapshot(bytes) : null;
      if (running && next) takeSnapshot(next);
    } catch {
      // A failed poll is retried on the next frame.
    } finally {
      busy = false;
    }
  }

  function frame() {
    if (!running) return;
    const t = performance.now();
    if (!busy && t - lastAsk >= minGap) {
      // Steps of exactly 1/15 s keep the rate at 15 Hz on 60 Hz frames; after a stall the
      // loop starts afresh instead of catching up in a burst.
      lastAsk = t - lastAsk > 2 * minGap ? t : lastAsk + minGap;
      void poll();
    }
    schedule();
  }

  function schedule() {
    handle = raf ? raf(frame) : setTimeout(frame, minGap);
  }

  function stop() {
    running = false;
    if (handle !== null) {
      if (raf && typeof handle === "number") cancelAnimationFrame(handle);
      else clearTimeout(handle);
    }
    handle = null;
    if (stopCurrent === stop) stopCurrent = null;
  }

  stopCurrent = stop;
  schedule();
  return stop;
}

/** Stops the polling loop, if one runs. */
export function stopPolling() {
  stopCurrent?.();
}
