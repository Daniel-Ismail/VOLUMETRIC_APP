// The interface's state: the latest snapshot, the settings, the window's own choices, the
// toasts, and the loop that polls the backend for snapshots.

import { create } from "zustand";
import { decodeSnapshot } from "../backend/decode";
import type { AppInfo, Backend, Settings, Snapshot, Tone } from "../backend/types";

/** At most this many snapshots a second. */
const POLL_HZ = 15;
/** How long a warning's toast stays (ms). */
const WARNING_TOAST_MS = 6000;
/** The belt height until the settings say otherwise (mm). */
const BELT_HEIGHT_MM = 800;

export type Theme = "dark" | "light" | "system";

export interface Toast {
  id: number;
  text: string;
  tone: Tone;
  /** When it goes (Date.now() ms). */
  until: number;
}

export interface AppState {
  snapshot: Snapshot | null;
  settings: Settings | null;
  appInfo: AppInfo | null;
  theme: Theme;
  toasts: Toast[];
  openPanels: string[];
  /** The 3D view shows which zones the sensors cover. */
  coverage: boolean;
  /** The 3D view draws the surface as a wire mesh. */
  mesh: boolean;
  /** The colour range applied to the height views (mm). */
  range: [number, number];
  /** Counts the requests to reset the 3D camera. */
  resetViewRequested: number;
  setRange(lo: number, hi: number): void;
  /** Merges `patch` into the settings; the first settings also set the range and theme. */
  setSettings(patch: Partial<Settings>): void;
  /** Shows `text` for `ms` milliseconds; returns the toast's id. */
  pushToast(text: string, tone: Tone, ms: number): number;
  dismissToast(id: number): void;
  openPanel(id: string): void;
  closePanel(id: string): void;
  togglePanel(id: string): void;
  requestResetView(): void;
}

let nextToastId = 1;

export const useApp = create<AppState>()((set, get) => ({
  snapshot: null,
  settings: null,
  appInfo: null,
  theme: "dark",
  toasts: [],
  openPanels: [],
  coverage: false,
  mesh: false,
  range: [0, BELT_HEIGHT_MM],
  resetViewRequested: 0,

  setRange: (lo, hi) => set({ range: [lo, hi] }),
  setSettings: (patch) => {
    const prev = get().settings;
    const settings = { ...prev, ...patch } as Settings;
    if (prev !== null) {
      set({ settings });
      return;
    }
    const [lo, hi] = settings.range ?? [0, null];
    set({
      settings,
      range: [lo, hi ?? settings.belt_height ?? BELT_HEIGHT_MM],
      theme: settings.theme ?? get().theme,
    });
  },
  pushToast: (text, tone, ms) => {
    const id = nextToastId++;
    set({ toasts: [...get().toasts, { id, text, tone, until: Date.now() + ms }] });
    return id;
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  openPanel: (id) => {
    if (!get().openPanels.includes(id)) set({ openPanels: [...get().openPanels, id] });
  },
  closePanel: (id) => set({ openPanels: get().openPanels.filter((p) => p !== id) }),
  togglePanel: (id) => {
    if (get().openPanels.includes(id)) get().closePanel(id);
    else get().openPanel(id);
  },
  requestResetView: () => set({ resetViewRequested: get().resetViewRequested + 1 }),
}));

/** The tone of a warning's toast: the tone it is published with when warn or bad, else warn. */
function warningTone(s: Snapshot, text: string): Tone {
  const [footer, tone] = s.warnings.footer;
  return footer === text && (tone === "warn" || tone === "bad") ? tone : "warn";
}

/** Stores `next` and toasts every warning that was not in force in the snapshot before. */
function takeSnapshot(next: Snapshot) {
  const app = useApp.getState();
  const before = new Set(app.snapshot?.warnings.active ?? []);
  useApp.setState({ snapshot: next });
  for (const text of next.warnings.active) {
    if (!before.has(text)) app.pushToast(text, warningTone(next, text), WARNING_TOAST_MS);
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
      lastAsk = t;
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
