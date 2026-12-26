// The commands of the mock: each answered from the mock's state the way the engine answers
// it, and the settings file's checks for a settings patch.

import type { AppInfo, DataQuery, PortEntry, Settings, SettingsReply } from "../types";
import { g6 } from "../../lib/format";
import { PALETTE_ORDER } from "../../lib/palette";
import { BAUD } from "../../lib/serial";
import { fmtIn, ulen } from "../../lib/units";
import { mockCount, mockQuery, mockTotals } from "./data";
import { DOT, N, RATE_HZ, RES, SEP, type MockState, localIso, localMs, tareExists } from "./scene";
import { dashboardData, exportData, spikeData } from "./windows";

/** What the commands need from the running mock besides its state. */
export interface CommandContext {
  st: MockState;
  /** Seconds on the mock's clock. */
  now(): number;
  emit(event: string, payload: unknown): void;
  /** The settings were saved: the engine says so with settings-changed. */
  saved(): void;
  /** Shows a command's message in the footer for a while (4 s unless given). */
  flash(text: string, seconds?: number): void;
}

export type Command = (args: Record<string, unknown>) => unknown;

/** How long the message of a new speed source stays in the footer (s), as the engine's. */
const FLASH_MODE_S = 5;

/** The footer message of each speed source when it is chosen, as the engine's. */
const MODE_CHANGE_TEXT: Record<Settings["speed_mode"], string> = {
  manual: "MANUAL: the belt is assumed to run at the typed speed",
  board:
    "BOARD: the belt speed follows the board's BELT SPEED line  ·  nothing is counted while none arrives",
  sensors: "SENSORS: the belt speed is measured from the movement of the material",
};

/** The local time as YYYYMMDD_HHMMSS, as the engine stamps the files it writes. */
function stamp(): string {
  return localIso(localMs()).replace(/[-:]/g, "").replace("T", "_");
}

/** The file name part of each export period, as the engine's. */
const EXPORT_FILE_PARTS: Record<string, string> = {
  reset: "since_reset",
  hour: "last_hour",
  today: "today",
  "24h": "last_24h",
  all: "all",
};

/** The sheets an export writes, one CSV file each, in the engine's order. */
const EXPORT_SHEETS = ["Summary", "Minutes", "Hours", "Days", "Settings"];

/** How many lines the tare terminal keeps, as the engine's. */
const TARE_LOG_LINES = 10;

/** A line of the tare terminal, stamped with the local time; the last ten stay. */
export function tareLine(st: MockState, msg: string) {
  const time = localIso(localMs()).substring(11);
  st.tareLog.push(`${time}  ${msg}`);
  if (st.tareLog.length > TARE_LOG_LINES) st.tareLog.shift();
}

/** A tare command's reply, also written to the terminal as the engine does. */
function logged(st: MockState, text: string): string {
  tareLine(st, text);
  return text;
}

/** The command table of the mock, by command name. */
export function mockCommands(ctx: CommandContext): Record<string, Command> {
  const { st, now, emit, saved, flash } = ctx;
  /** The recordings deleted since the mock started, by id. */
  const deleted = new Set<number>();
  return {
    settings_get: () => structuredClone(st.settings),
    settings_set: ({ patch }) => {
      if (typeof patch !== "object" || patch === null || Array.isArray(patch)) {
        throw "the patch is not an object";
      }
      const mode = st.settings.speed_mode;
      const rejected = applyPatch(st.settings, patch as Record<string, unknown>);
      if (st.settings.speed_mode !== mode) {
        flash(MODE_CHANGE_TEXT[st.settings.speed_mode], FLASH_MODE_S);
      }
      const reply: SettingsReply = { settings: structuredClone(st.settings), rejected };
      emit("settings-changed", structuredClone(st.settings));
      return reply;
    },
    import_viewer_settings: ({ path }) => {
      if (typeof path !== "string" || !path.trim()) throw "no file given";
      return `took 19 settings${DOT}tare ${RES}x${RES}`;
    },
    import_viewer_history: ({ path }) => {
      if (typeof path !== "string" || !path.trim()) throw "no file given";
      return `added 1440 minutes${DOT}0 already stored${DOT}0 lines skipped`;
    },
    ports_list: (): PortEntry[] => [
      { device: "COM3", description: "USB Serial Device" },
      { device: "COM4", description: "" },
    ],
    source_connect: ({ kind, port, path }) => {
      if (kind === "serial") {
        if (typeof port !== "string" || !port.trim()) throw "no serial port given";
        st.link = { text: `${port}${DOT}${BAUD}`, ok: true, demo: false, replay: false };
      } else if (kind === "demo") {
        st.link = { text: `DEMO${DOT}simulated belt`, ok: true, demo: true, replay: false };
      } else if (kind === "replay") {
        if (typeof path !== "string" || !path.trim()) throw "no recording given";
        // The title is the file name without "_frames.csv", as the engine's.
        const name = path.split(/[\\/]/).pop() ?? path;
        const title = name.endsWith("_frames.csv") ? name.substring(0, name.length - 11) : name;
        st.link = { text: `REPLAY${DOT}${title}`, ok: true, demo: false, replay: true };
      } else {
        throw `unknown source '${String(kind)}'`;
      }
      emit("link-changed", { ...st.link });
      emit("source-changed", kind);
      return null;
    },
    pause: ({ on }) => {
      st.paused = Boolean(on);
      return null;
    },
    reset_total: () => {
      st.totalMm3 = 0;
      st.liveS = 0;
      st.sinceMs = localMs();
      flash("total reset");
      st.dashNote = "total reset";
      return "total reset";
    },
    set_centre: () => {
      let text = "load centre: nothing on the belt";
      if (Number.isFinite(st.centreMm)) {
        st.settings.track_ref = st.centreMm;
        saved();
        const unit = st.settings.units;
        text = `load centre set  (${ulen(st.centreMm, unit)} ${unit} from the sensor row)`;
      }
      flash(text);
      st.dashNote = text;
      return text;
    },
    sensor_set_aside: ({ sensor, on }) => {
      const s = Number(sensor);
      if (!(Number.isInteger(s) && s >= 0 && s < N)) throw `S${s + 1}: no such sensor`;
      st.aside[s] = Boolean(on);
      return `S${s + 1} ${on ? "set aside" : "in use"}`;
    },
    tare_start: ({ mode, value }) => {
      const v = Number(value);
      if (!(Number.isFinite(v) && v > 0)) throw `'${String(value)}' is not a tare duration`;
      if (mode !== "s" && mode !== "f") throw `unknown tare duration mode '${String(mode)}'`;
      const what = mode === "s" ? `${g6(v)} s` : `${Math.max(1, Math.round(v))} frames per sensor`;
      const seconds = mode === "s" ? v : Math.max(1, Math.round(v)) / RATE_HZ;
      st.tareTest = { start: now(), seconds };
      st.settings.tare_duration = mode === "s" ? [v, "s"] : [Math.max(1, Math.round(v)), "f"];
      saved();
      const text = `> TARE TEST ${what}${DOT}keep the belt EMPTY`;
      tareLine(st, text);
      return text;
    },
    tare_cancel: () => {
      if (!st.tareTest) return logged(st, "no tare test is running");
      st.tareTest = null;
      return logged(st, `tare test cancelled${DOT}nothing changed`);
    },
    tare_toggle: ({ on }) => {
      st.settings.tare_on = Boolean(on);
      saved();
      return logged(st, on ? "tare ON" : `tare OFF${DOT}every zone uses the belt height`);
    },
    tare_edit: ({ sensor, zone, mm }) => {
      const s = Number(sensor);
      const z = Number(zone);
      if (!(Number.isInteger(s) && s >= 0 && s < N && Number.isInteger(z) && z >= 0 && z < RES * RES)) {
        return logged(st, "! no such zone");
      }
      const unit = st.settings.units;
      if (mm !== null && !(typeof mm === "number" && mm >= 10 && mm <= 10000)) {
        const shown = typeof mm === "number" ? fmtIn(mm, unit) : String(mm);
        return logged(st, `! '${shown}' is not a distance (${fmtIn(10, unit)}..${fmtIn(10000, unit)} ${unit})`);
      }
      st.tareUndo.push(st.tare && Float32Array.from(st.tare));
      st.tare ??= new Float32Array(N * RES * RES).fill(Number.NaN);
      st.tare[s * RES * RES + z] = mm === null ? Number.NaN : (mm as number);
      saved();
      const val = mm === null ? "not set (belt height)" : `${ulen(mm as number, unit)} ${unit}`;
      return logged(st, `S${s + 1} R${Math.floor(z / RES) + 1} C${(z % RES) + 1} = ${val}`);
    },
    tare_undo: () => {
      const prev = st.tareUndo.pop();
      if (prev === undefined) return logged(st, "nothing to undo");
      st.tare = prev;
      saved();
      return logged(st, `undone${DOT}previous tare back`);
    },
    tare_clear: () => {
      if (!tareExists(st)) return logged(st, `no ${RES}x${RES} tare to clear`);
      st.tareUndo.push(st.tare);
      st.tare = null;
      saved();
      return logged(st, `${RES}x${RES} tare cleared (UNDO brings it back)`);
    },
    filter_set: ({ on, maxHMm, spikeMm, confirm }) => {
      const f = st.filter;
      for (const v of [maxHMm, spikeMm]) {
        if (v !== undefined && !Number.isFinite(v)) throw `'${String(v)}' is not a height`;
      }
      const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
      if (typeof on === "boolean") f.on = on;
      if (typeof maxHMm === "number") f.max_h_mm = clamp(maxHMm, 50, Math.max(50, st.settings.belt_height));
      if (typeof spikeMm === "number") f.spike_mm = clamp(spikeMm, 20, 400);
      if (typeof confirm === "number") f.confirm = clamp(Math.round(confirm), 1, 10);
      saved();
      return null;
    },
    spike_reset: () => {
      st.lone = 0;
      st.spikeFrom = st.framesTotal;
      st.spikeSinceMs = localMs();
      st.spikeNote = "counters reset";
      return null;
    },
    spike_data: () => spikeData(st, now()),
    dashboard_data: ({ range }) => dashboardData(st, String(range)),
    export_data: ({ period }) => exportData(st, String(period)),
    export_csv: ({ period }) => {
      const part = EXPORT_FILE_PARTS[String(period)];
      if (part === undefined) throw `no such period: ${String(period)}`;
      const base = `mining_sentry_${part}_${stamp()}`;
      return EXPORT_SHEETS.map((sheet) => `C:\\MiningSentry\\exports\\${base}_${sheet}.csv`);
    },
    export_workbook: ({ period }) => {
      const part = EXPORT_FILE_PARTS[String(period)];
      if (part === undefined) throw `no such period: ${String(period)}`;
      return `C:\\MiningSentry\\exports\\workbook_${part}_${stamp()}.xlsx`;
    },
    export_report: ({ period }) => {
      const part = EXPORT_FILE_PARTS[String(period)];
      if (part === undefined) throw `no such period: ${String(period)}`;
      const base = `C:\\MiningSentry\\exports\\report_${part}_${stamp()}`;
      return [`${base}.pdf`, `${base}.png`];
    },
    export_spike_csv: () => {
      const name = `spike_stats_${stamp()}.csv`;
      st.spikeNote = `saved exports\\${name}`;
      return `C:\\MiningSentry\\exports\\${name}`;
    },
    export_volume_csv: () => {
      const name = `volume_log_${stamp()}.csv`;
      st.dashNote = `saved ${name}`;
      return `C:\\MiningSentry\\exports\\${name}`;
    },
    recording_start: () => {
      st.recording = true;
      return "C:\\MiningSentry\\data\\recordings\\tof_rec.csv";
    },
    recording_stop: () => {
      if (!st.recording) throw "no recording is running";
      st.recording = false;
      return `recording saved${SEP}tof_rec.csv  +  tof_rec_kpi.csv`;
    },
    recording_delete: ({ id }) => {
      const rows = mockQuery({ tab: "recordings" }, deleted).rows;
      if (!rows.some((row) => row[0] === id)) throw `no recording ${String(id)}`;
      deleted.add(Number(id));
      return `recording ${String(id)} deleted`;
    },
    data_query: ({ q }) => mockQuery(q as DataQuery, deleted),
    data_count: ({ q }) => mockCount(q as DataQuery, deleted),
    data_totals: ({ q }) => mockTotals(q as DataQuery, deleted),
    data_export_csv: ({ q }) => {
      const { tab, from, to } = q as DataQuery;
      // The days, with the times of the day unless both ends are midnights.
      const whole = [from, to].every((t) => !t || t.endsWith("T00:00:00"));
      const part = (t?: string) =>
        t ? t.substring(0, whole ? 10 : 19).replace(/[-:]/g, "").replace("T", "_") : "all";
      return `C:\\MiningSentry\\exports\\data_${tab}_${part(from)}_${part(to)}.csv`;
    },
    save_snapshot_png: () => "C:\\MiningSentry\\exports\\tof_snapshot.png",
    open_folder: ({ kind }) => {
      const paths: Record<string, string> = {
        data: "C:\\MiningSentry\\data",
        exports: "C:\\MiningSentry\\exports",
        recordings: "C:\\MiningSentry\\data\\recordings",
        log: "C:\\MiningSentry\\data\\mining_sentry.log",
      };
      if (!(String(kind) in paths)) throw `unknown folder '${String(kind)}'`;
      return paths[String(kind)];
    },
    open_page_window: ({ page }) => {
      if (page !== "history" && page !== "alerts") throw `no window for the page '${String(page)}'`;
      window.open(`?window=${page}`, `page-${page}`, "width=1100,height=760");
      return null;
    },
    app_info: (): AppInfo => ({
      version: "0.1.0",
      exe_dir: "C:\\MiningSentry",
      data_dir: "C:\\MiningSentry\\data",
      exports_dir: "C:\\MiningSentry\\exports",
      fallback: false,
      log_path: "C:\\MiningSentry\\data\\mining_sentry.log",
      webview2_version: null,
      engine_bundled: false,
      build: "0.1.0 mock",
      store_ok: true,
      data_bytes: 48_300_000,
      baud: BAUD,
    }),
    log_line: ({ level }) => {
      if (level !== "info" && level !== "warn" && level !== "error") {
        throw `unknown log level '${String(level)}'`;
      }
      return null;
    },
  };
}

// ---- Settings patches ----

const ONE_OF: Partial<Record<keyof Settings, readonly string[]>> = {
  units: ["mm", "cm", "m", "in", "ft"],
  palette: PALETTE_ORDER,
  raw_view: ["raw", "avg"],
  fill_mode: ["hold", "avg", "zero"],
  speed_mode: ["manual", "board", "sensors"],
  time_base: ["min", "h"],
  theme: ["dark", "light", "system"],
};

const BETWEEN: Partial<Record<keyof Settings, [number, number]>> = {
  belt_height: [50, 10000],
  spacing: [0, 10000],
  speed: [0, 50000],
  track_max: [1, 5000],
  track_wobble: [1, 5000],
  track_ref: [-5000, 5000],
};

/** The most characters a site name keeps. */
const SITE_NAME_MAX = 64;
/** The time of the daily reset, "HH:MM". */
const DAILY_RESET = /^([01]\d|2[0-3]):[0-5]\d$/;

function isNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** Applies `patch` with the settings file's checks; the keys not taken, in the patch's order. */
function applyPatch(s: Settings, patch: Record<string, unknown>): string[] {
  const rejected: string[] = [];
  const rec = s as unknown as Record<string, unknown>;
  for (const [key, v] of Object.entries(patch)) {
    const k = key as keyof Settings;
    let ok = false;
    if (ONE_OF[k]) {
      ok = typeof v === "string" && ONE_OF[k].includes(v);
    } else if (BETWEEN[k]) {
      const [lo, hi] = BETWEEN[k];
      ok = isNum(v) && v >= lo && v <= hi;
    } else if (k === "range_auto" || k === "tare_on") {
      rec[k] = Boolean(v);
      continue;
    } else if (k === "avg_samples" || k === "fill_around") {
      ok = isNum(v) && Number.isInteger(v);
      if (ok) {
        rec[k] = Math.min(Math.max(v as number, 1), k === "avg_samples" ? 1000 : 7);
        continue;
      }
    } else if (k === "range") {
      ok = Array.isArray(v) && v.length === 2 && isNum(v[0]) && (v[1] === null || isNum(v[1]));
      if (ok) {
        const [lo, hi] = v as [number, number | null];
        const l = Math.max(lo, 0);
        s.range = [l, hi === null ? null : Math.max(hi, l + 1)];
        continue;
      }
    } else if (k === "tare_duration") {
      ok = Array.isArray(v) && v.length === 2 && isNum(v[0]) && v[0] > 0 && (v[1] === "s" || v[1] === "f");
    } else if (k === "density") {
      ok = v === null || (isNum(v) && v >= 1e-6 && v <= 30000);
      s.density = ok ? (v as number | null) : null;
      if (ok) continue;
    } else if (k === "retention_days") {
      ok = isNum(v) && Number.isInteger(v) && v >= 1 && v <= 365;
    } else if (k === "site_name") {
      ok = typeof v === "string";
      if (ok) {
        s.site_name = [...(v as string).trim()].filter((_, i) => i < SITE_NAME_MAX).join("").trimEnd();
        continue;
      }
    } else if (k === "daily_reset") {
      ok = v === null || (typeof v === "string" && DAILY_RESET.test(v));
      if (ok && v !== s.daily_reset) s.daily_reset_since = localIso(Date.now());
    }
    if (ok) rec[k] = structuredClone(v);
    else rejected.push(key);
  }
  return rejected;
}
