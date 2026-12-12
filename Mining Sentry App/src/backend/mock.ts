// A backend for a plain browser: a simulated belt in the live manual state, published at
// 15 Hz as real snapshot bytes, and every command answered from a small state, so each panel
// runs without the app.

import { encodeSnapshot } from "./encode";
import { MAGIC } from "./decode";
import type {
  AppInfo,
  ArrayDesc,
  Backend,
  DashboardData,
  ExportData,
  PortEntry,
  Settings,
  SettingsReply,
  SnapshotHead,
  SpikeData,
  Tile,
  Tone,
  Warning,
} from "./types";

const RATE_HZ = 15;
const N = 3;
const RES = 8;
const MESH_PER_ZONE = 4;
const FOV_DEG = 45;
const DEADBAND_MM = 15;
/** The box on the belt: its speed along the belt and its size (mm). */
const BOX_SPEED_MMS = 260;
const BOX_WIDTH_MM = 250;
const BOX_LENGTH_MM = 300;
const BOX_HEIGHT_MM = 360;
const BAUD = 921600;
const RAW_LINES = 12;
const DOT = " · ";
const SEP = "  ·  ";

/** The settings of the mock: the file's defaults with the box's speed typed in. */
function defaultSettings(): Settings {
  return {
    units: "mm",
    palette: "THERMAL",
    range: [0, null],
    range_auto: false,
    tare_on: true,
    raw_view: "raw",
    avg_samples: 20,
    fill_mode: "hold",
    fill_around: 1,
    tare_duration: [5, "s"],
    belt_height: 800,
    spacing: 300,
    speed: BOX_SPEED_MMS,
    speed_mode: "manual",
    time_base: "h",
    density: null,
    track_max: 50,
    track_wobble: 30,
    track_ref: 0,
    tare: {},
    theme: "dark",
    retention_days: 30,
  };
}

// ---- Number texts (the rules of the backend's formatters, enough for the mock) ----

function stripZeros(s: string): string {
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

function withCommas(s: string): string {
  const [int, frac] = s.split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return frac === undefined ? grouped : `${grouped}.${frac}`;
}

function fmtSig(x: number, sig: number): string {
  if (!Number.isFinite(x)) return "—";
  if (x === 0) return "0";
  const dec = Math.max(0, sig - 1 - Math.floor(Math.log10(Math.abs(x))));
  return stripZeros(withCommas(x.toFixed(dec)));
}

function fmtCompact(x: number, sig: number): string {
  if (Math.abs(x) >= 999_999.5) return `${fmtSig(x / 1e6, 3)}M`;
  if (Math.abs(x) >= 99_999.5) return `${withCommas((x / 1e3).toFixed(0))}k`;
  return fmtSig(x, sig);
}

function fmtPlain(x: number, sig: number): string {
  if (x === 0) return "0";
  const dec = Math.max(0, sig - 1 - Math.max(0, Math.floor(Math.log10(Math.abs(x)))));
  return stripZeros(x.toFixed(dec));
}

function hms(s: number): string {
  const t = Math.floor(s);
  const mm = String(Math.floor(t / 60) % 60).padStart(2, "0");
  const ss = String(t % 60).padStart(2, "0");
  return `${Math.floor(t / 3600)}:${mm}:${ss}`;
}

function hhmm(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** Unix ms of the local wall time, as the backend stamps it. */
function localMs(): number {
  return Date.now() - new Date().getTimezoneOffset() * 60_000;
}

function linspace(a: number, b: number, n: number): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = n === 1 ? a : a + ((b - a) * i) / (n - 1);
  return out;
}

/** A small repeatable noise source. */
function noise(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32 - 0.5;
  };
}

type Listener = (payload: unknown) => void;

interface TareTest {
  start: number;
  seconds: number;
}

/** The mock's state: everything the commands change. */
interface MockState {
  settings: Settings;
  paused: boolean;
  recording: boolean;
  link: { text: string; ok: boolean; demo: boolean; replay: boolean };
  filter: { on: boolean; max_h_mm: number; spike_mm: number; confirm: number };
  tareExists: boolean;
  tareUndo: boolean[];
  tareLog: string[];
  tareTest: TareTest | null;
  totalMm3: number;
  liveS: number;
  sinceMs: number;
  minuteMm3: number;
  framesTotal: number;
  lone: number;
  /** The load centre across the belt (mm); NaN with nothing on the belt. */
  centreMm: number;
  avg: Float32Array;
  /** Scene time and frame count: they stand still while paused, and so does the picture. */
  sceneT: number;
  sceneFrame: number;
  /** A footer message and when it goes (s on the mock's clock). */
  flash: { text: string; until: number } | null;
}

/** How long a command's footer message stays (s), as in the engine. */
const FLASH_S = 4;

const TARE_HELP = [
  "Belt EMPTY -> set the time -> START TARE.",
  "Every zone's distance is averaged and saved;",
  "height = tare - distance from then on.",
];

export function mockBackend(): Backend & { dispose(): void } {
  const listeners = new Map<string, Set<Listener>>();
  const t0 = performance.now();
  const st: MockState = {
    settings: defaultSettings(),
    paused: false,
    recording: false,
    link: { text: `COM3${DOT}${BAUD}`, ok: true, demo: false, replay: false },
    filter: { on: true, max_h_mm: 680, spike_mm: 120, confirm: 3 },
    tareExists: false,
    tareUndo: [],
    tareLog: [],
    tareTest: null,
    totalMm3: 0,
    liveS: 0,
    sinceMs: localMs(),
    minuteMm3: 0,
    framesTotal: 0,
    lone: 0,
    centreMm: Number.NaN,
    avg: new Float32Array(0),
    sceneT: 0,
    sceneFrame: 0,
    flash: null,
  };
  let seq = 0;
  let last = 0;
  let latest: Uint8Array = new Uint8Array(0);

  function emit(event: string, payload: unknown) {
    for (const cb of listeners.get(event) ?? []) cb(payload);
  }

  function now(): number {
    return (performance.now() - t0) / 1000;
  }

  function tick() {
    const t = now();
    const dt = Math.min(Math.max(t - last, 0), 5);
    last = t;
    seq += 1;
    if (!st.paused) {
      st.sceneT += dt;
      st.sceneFrame += 1;
    }
    latest = publish(st, seq, t, dt);
    if (st.tareTest && t - st.tareTest.start >= st.tareTest.seconds) {
      st.tareTest = null;
      st.tareUndo.push(st.tareExists);
      st.tareExists = true;
      tareLine(st, "tare saved · 8x8 S1 S2 S3");
      emit("toast", { text: "tare saved", tone: "ok", ms: 3000 });
      saved();
    }
  }

  /** The settings were saved: the engine says so with settings-changed. */
  function saved() {
    emit("settings-changed", structuredClone(st.settings));
  }

  function flash(text: string) {
    st.flash = { text, until: now() + FLASH_S };
  }

  tick();
  const timer = setInterval(tick, 1000 / RATE_HZ);

  const commands: Record<string, (args: Record<string, unknown>) => unknown> = {
    settings_get: () => structuredClone(st.settings),
    settings_set: ({ patch }) => {
      if (typeof patch !== "object" || patch === null || Array.isArray(patch)) {
        throw "the patch is not an object";
      }
      const rejected = applyPatch(st.settings, patch as Record<string, unknown>);
      const reply: SettingsReply = { settings: structuredClone(st.settings), rejected };
      emit("settings-changed", structuredClone(st.settings));
      return reply;
    },
    ports_list: (): PortEntry[] => [
      { device: "COM3", description: "USB Serial Device (COM3)" },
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
        const title = path.split(/[\\/]/).pop() ?? path;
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
      return "total reset";
    },
    set_centre: () => {
      let text = "load centre: nothing on the belt";
      if (Number.isFinite(st.centreMm)) {
        st.settings.track_ref = st.centreMm;
        saved();
        text = `load centre set  (${st.centreMm.toFixed(0)} mm from the sensor row)`;
      }
      flash(text);
      return text;
    },
    tare_start: ({ mode, value }) => {
      const v = Number(value);
      if (!(Number.isFinite(v) && v > 0)) throw `'${String(value)}' is not a tare duration`;
      if (mode !== "s" && mode !== "f") throw `unknown tare duration mode '${String(mode)}'`;
      const what = mode === "s" ? `${v} s` : `${Math.max(1, Math.round(v))} frames per sensor`;
      const seconds = mode === "s" ? v : Math.max(1, Math.round(v)) / RATE_HZ;
      st.tareTest = { start: now(), seconds };
      st.settings.tare_duration = mode === "s" ? [v, "s"] : [Math.max(1, Math.round(v)), "f"];
      saved();
      const text = `> TARE TEST ${what}${DOT}keep the belt EMPTY`;
      tareLine(st, text);
      return text;
    },
    tare_cancel: () => {
      if (!st.tareTest) return "no tare test is running";
      st.tareTest = null;
      const text = `tare test cancelled${DOT}nothing changed`;
      tareLine(st, text);
      return text;
    },
    tare_toggle: ({ on }) => {
      st.settings.tare_on = Boolean(on);
      saved();
      return on ? "tare ON" : `tare OFF${DOT}every zone uses the belt height`;
    },
    tare_edit: ({ sensor, zone, mm }) => {
      const s = Number(sensor);
      const z = Number(zone);
      if (!(Number.isInteger(s) && s >= 0 && s < N && Number.isInteger(z) && z >= 0 && z < RES * RES)) {
        return "! no such zone";
      }
      const h = st.settings.belt_height;
      if (mm !== null && !(typeof mm === "number" && mm >= 1 && mm <= 4 * h)) {
        return `! '${String(mm)}' is not a distance (1..${4 * h} mm)`;
      }
      st.tareUndo.push(st.tareExists);
      st.tareExists = true;
      saved();
      const val = mm === null ? "not set (belt height)" : `${(mm as number).toFixed(0)} mm`;
      return `S${s + 1} R${Math.floor(z / RES) + 1} C${(z % RES) + 1} = ${val}`;
    },
    tare_undo: () => {
      const prev = st.tareUndo.pop();
      if (prev === undefined) return "nothing to undo";
      st.tareExists = prev;
      saved();
      return `undone${DOT}previous tare back`;
    },
    tare_clear: () => {
      if (!st.tareExists) return "no 8x8 tare to clear";
      st.tareUndo.push(true);
      st.tareExists = false;
      saved();
      return "8x8 tare cleared (UNDO brings it back)";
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
      return null;
    },
    spike_data: () => spikeData(st, now()),
    dashboard_data: ({ range }) => dashboardData(st, String(range)),
    export_data: ({ period }) => exportData(st, String(period)),
    export_csv: ({ period }) => {
      const p = typeof period === "string" ? period : "reset";
      return ["volume", "minutes", "seconds", "tracking", "summary"].map(
        (sheet) => `C:\\MiningSentry\\exports\\tof_${sheet}_${p}.csv`,
      );
    },
    export_spike_csv: () => "C:\\MiningSentry\\exports\\tof_spikes.csv",
    export_volume_csv: () => "C:\\MiningSentry\\exports\\tof_volume_log.csv",
    recording_start: () => {
      st.recording = true;
      return "C:\\MiningSentry\\exports\\recordings\\tof_rec.csv";
    },
    recording_stop: () => {
      if (!st.recording) throw "no recording is running";
      st.recording = false;
      return `recording saved${SEP}tof_rec.csv  +  tof_rec_kpi.csv`;
    },
    save_snapshot_png: () => "C:\\MiningSentry\\exports\\tof_snapshot.png",
    open_folder: ({ kind }) => {
      const paths: Record<string, string> = {
        data: "C:\\MiningSentry\\data",
        exports: "C:\\MiningSentry\\exports",
        recordings: "C:\\MiningSentry\\exports\\recordings",
        log: "C:\\MiningSentry\\data\\mining_sentry.log",
      };
      if (!(String(kind) in paths)) throw `unknown folder '${String(kind)}'`;
      return paths[String(kind)];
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
    }),
    log_line: ({ level }) => {
      if (level !== "info" && level !== "warn" && level !== "error") {
        throw `unknown log level '${String(level)}'`;
      }
      return null;
    },
  };

  return {
    /** Stops the scene; the last snapshot stays. */
    dispose() {
      clearInterval(timer);
    },
    async snapshot(since) {
      if (seq > Number(since)) return latest;
      const empty = new Uint8Array(16);
      empty.set(MAGIC, 0);
      new DataView(empty.buffer).setBigUint64(8, BigInt(seq), true);
      return empty;
    },
    async invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
      const run = commands[cmd];
      if (!run) throw `unknown command '${cmd}'`;
      return run(args) as T;
    },
    listen(event, cb) {
      const set = listeners.get(event) ?? new Set<Listener>();
      listeners.set(event, set);
      set.add(cb);
      return () => {
        set.delete(cb);
      };
    },
  };
}

function tareLine(st: MockState, msg: string) {
  const d = new Date(localMs());
  const time = d.toISOString().substring(11, 19);
  st.tareLog.push(`${time}  ${msg}`);
  if (st.tareLog.length > 12) st.tareLog.shift();
}

// ---- Settings patches ----

const ONE_OF: Partial<Record<keyof Settings, readonly string[]>> = {
  units: ["mm", "cm", "m", "in", "ft"],
  palette: ["THERMAL", "CLASSIC"],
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
    }
    if (ok) rec[k] = structuredClone(v);
    else rejected.push(key);
  }
  return rejected;
}

// ---- The scene ----

/** One publication of the simulated belt: the snapshot bytes at time `t`. */
function publish(st: MockState, seq: number, t: number, dt: number): Uint8Array {
  const s = st.settings;
  const h = s.belt_height;
  const spacing = s.spacing;
  const half = h * Math.tan(((FOV_DEG / 2) * Math.PI) / 180);
  const x1 = (spacing * (N - 1)) / 2 + half;
  const step = (2 * half) / (RES * MESH_PER_ZONE);
  const nx = Math.min(Math.ceil((2 * x1) / step) + 1, 500);
  const ny = RES * MESH_PER_ZONE + 1;
  const xs = linspace(-x1, x1, nx);
  const ys = linspace(-half, half, ny);
  const centres = Array.from({ length: N }, (_, i) => (i - (N - 1) / 2) * spacing);
  const covered = Array.from(xs, (x) => centres.some((c) => Math.abs(x - c) <= half + 1e-6));

  // The box runs along the belt and sways a little across it; its centre stays in view.
  const ts = st.sceneT;
  const by = -half + ((ts * BOX_SPEED_MMS) % (2 * half));
  const bx = -20 + 8 * Math.sin((2 * Math.PI * ts) / 20);
  const rnd = noise(st.sceneFrame);

  function height(x: number, y: number): number {
    const edge = Math.max(0, (Math.abs(x) - 0.65 * x1) / (0.35 * x1)) * 40;
    let z = edge;
    if (Math.abs(x - bx) <= BOX_WIDTH_MM / 2 && Math.abs(y - by) <= BOX_LENGTH_MM / 2) {
      z = BOX_HEIGHT_MM + 20 * Math.cos((x - bx) / BOX_WIDTH_MM);
    }
    return Math.min(Math.max(z + 3 * rnd(), 0), h);
  }

  const surface = new Float32Array(nx * ny);
  const profile = new Float32Array(nx);
  for (let r = 0; r < ny; r++) {
    for (let c = 0; c < nx; c++) {
      const v = covered[c] ? height(xs[c], ys[r]) : Number.NaN;
      surface[r * nx + c] = v;
      if (covered[c]) profile[c] = Math.max(profile[c], v);
      else profile[c] = Number.NaN;
    }
  }

  // The sensors: every zone's height and distance, row-major board order.
  const zones = N * RES * RES;
  const zoneH = new Float32Array(zones);
  const raw = new Float32Array(zones);
  if (st.avg.length !== zones) st.avg = new Float32Array(zones).fill(h);
  const zoneMm = (2 * half) / RES;
  for (let sn = 0; sn < N; sn++) {
    for (let r = 0; r < RES; r++) {
      for (let c = 0; c < RES; c++) {
        const i = sn * RES * RES + r * RES + c;
        const zh = height(centres[sn] - half + (c + 0.5) * zoneMm, half - (r + 0.5) * zoneMm);
        zoneH[i] = zh;
        raw[i] = Math.round(h - zh);
        if (!st.paused) st.avg[i] += (raw[i] - st.avg[i]) / s.avg_samples;
      }
    }
  }
  const avg = Float32Array.from(st.avg);
  const tareDist = new Float32Array(zones).fill(st.tareExists ? h : Number.NaN);
  const tareLive = new Float32Array(zones).fill(st.tareTest ? h : Number.NaN);

  // Key figures.
  const dx = xs.length > 1 ? xs[1] - xs[0] : 0;
  const dy = ys.length > 1 ? ys[1] - ys[0] : 0;
  let peak = 0;
  let sum = 0;
  let cells = 0;
  let occupied = 0;
  let weighted = 0;
  let mass = 0;
  for (let r = 0; r < ny; r++) {
    for (let c = 0; c < nx; c++) {
      const v = surface[r * nx + c];
      if (Number.isNaN(v)) continue;
      cells += 1;
      sum += v;
      peak = Math.max(peak, v);
      if (v > DEADBAND_MM) {
        occupied += 1;
        weighted += v * xs[c];
        mass += v;
      }
    }
  }
  const mean = cells ? sum / cells : 0;
  const volMm3 = sum * dx * dy;
  const xsec = volMm3 / (2 * half);
  const profileMm2 = profile.reduce((a, v) => (Number.isNaN(v) ? a : a + v), 0) * dx;
  const used = s.speed_mode === "manual" ? s.speed : 0;
  const counting = !st.paused && used > 0;
  const flow = counting ? xsec * used : 0;
  if (counting) {
    st.totalMm3 += flow * dt;
    st.minuteMm3 += flow * dt;
    st.liveS += dt;
  }
  if (!st.paused) {
    st.framesTotal += N;
    st.lone += rnd() > 0.3 ? 1 : 0;
  }
  const centre = mass > 0 ? weighted / mass : Number.NaN;
  st.centreMm = centre;
  const offset = Number.isFinite(centre) ? centre - s.track_ref : null;

  const combos: string[][] = [["S1"], ["S2"], ["S3"], ["S1", "S2"], ["S2", "S3"], ["S1", "S3"], ["S1", "S2", "S3"]];
  const volumeRow = combos.map((names): [string, number, string] => {
    const idx = names.map((nm) => Number(nm.substring(1)) - 1);
    let colSum = 0;
    let cols = 0;
    for (let c = 0; c < nx; c++) {
      if (!idx.some((i) => Math.abs(xs[c] - centres[i]) <= half)) continue;
      cols += 1;
      for (let r = 0; r < ny; r++) colSum += surface[r * nx + c] || 0;
    }
    const v = cols ? colSum * dx * dy * (nx / cols) : 0;
    return [names.join("+"), v, fmtSig(v / 1e6, 4)];
  });

  // Texts.
  const tb = s.time_base === "min" ? 60 : 3600;
  const speedLabel = `mm/${s.time_base}`;
  const flowLabel = `L/${s.time_base}`;
  const noSpeed = "set the belt speed";
  const tile = (caption: string, value: string, unit: string, tone: Tone, sub: string, subTone: Tone): Tile => ({
    caption,
    value,
    unit,
    tone,
    sub,
    sub_tone: subTone,
  });
  const meas = BOX_SPEED_MMS;
  const differs = used > 0 && Math.abs(meas - used) > 0.15 * used;
  const flowText = used > 0 ? fmtCompact((flow * tb) / 1e6, 4) : "—";
  const flowSub: [string, Tone] =
    used <= 0
      ? [noSpeed, "warn"]
      : st.paused
        ? ["paused", "warn"]
        : [`at ${fmtPlain(used * tb, 5)} ${speedLabel}`, "muted"];
  const spdText = fmtSig(meas * tb, 4);
  const setText = used > 0 ? fmtPlain(s.speed * tb, 5) : "";
  const spdSub: [string, Tone] =
    used <= 0 ? ["no belt speed set", "muted"] : differs ? [`set ${setText}${SEP}DIFFERS`, "bad"] : [`set ${setText}`, "muted"];
  const track = trackHead(offset, s.track_max, s.track_wobble, s.track_ref);
  const centreTile = tile(
    "LOAD CENTRE",
    offset === null ? "—" : `${offset >= 0 ? "+" : "−"}${Math.abs(offset).toFixed(0)}`,
    "mm",
    "ink",
    offset === null ? "no load" : `swing ±${((track.pp_mm ?? 0) / 2).toFixed(0)}${SEP}limit ${s.track_wobble}`,
    "muted",
  );

  // Warnings in the engine's order; the footer shows a command's message first, then the
  // tracking warning, else the frame counts.
  const trackWarning = track.state === "wander" || track.state === "wobble" ? track.text : null;
  const active: Warning[] = [];
  if (trackWarning) active.push({ key: track.state, text: trackWarning, tone: "bad" });
  const flashText = st.flash && t < st.flash.until ? st.flash.text : null;
  const footer: [string, Tone] = flashText
    ? [flashText, "muted"]
    : trackWarning
      ? [trackWarning, "bad"]
      : [`frames ${st.framesTotal}${SEP}bad 0`, "muted"];
  if (differs) active.push({ key: "differs", text: "DIFFERS", tone: "bad" });
  if (used <= 0 && !st.paused) {
    active.push({ key: "no-speed", text: `BELT SPEED NOT SET${SEP}nothing is counted`, tone: "warn" });
  }

  const fresh = true;
  const sensors = Array.from({ length: N }, () => ({
    rate_hz: RATE_HZ,
    age_s: 0.02,
    health: [`● ${RATE_HZ.toFixed(1)} Hz`, "ok"] as [string, Tone],
  }));
  const tareTest = st.tareTest
    ? (() => {
        const done = Math.min(t - st.tareTest.start, st.tareTest.seconds);
        return {
          progress: done / st.tareTest.seconds,
          text: `${done.toFixed(1)} / ${st.tareTest.seconds} s`,
          running_means_in_arrays: true,
        };
      })()
    : null;
  const tabText = tareTest
    ? `TARE  ${Math.floor(100 * tareTest.progress)}%`
    : st.tareExists
      ? s.tare_on
        ? "TARE  ●"
        : "TARE  ○"
      : "TARE";
  const fillSquare = 2 * s.fill_around + 1;
  const linkPill: [string, Tone] = [
    `${st.link.ok ? "●  " : "○  "}${st.link.text}`,
    st.link.ok ? (st.link.demo ? "warn" : "ok") : "bad",
  ];
  const runPill: [string, Tone] = st.paused ? ["○  PAUSED", "warn"] : st.recording ? ["●  REC", "bad"] : ["●  LIVE", "accent"];
  const foot = Math.round(2 * half);
  const tareText = st.tareExists ? `tare ${RES}×${RES} ${s.tare_on ? "ON" : "OFF"}` : "no tare (flat belt)";

  const arrays: [string, Float32Array | Uint8Array][] = [
    ["surface", surface],
    ["profile", profile],
    ["xs", xs],
    ["ys", ys],
    ["zone_h", zoneH],
    ["raw", raw],
    ["avg", avg],
    ["removed", new Uint8Array(zones)],
    ["blocked", new Uint8Array(zones)],
    ["tare_dist", tareDist],
    ["tare_live", tareLive],
  ];
  const head: SnapshotHead = {
    seq,
    t,
    wall_ms: localMs(),
    n: N,
    res: RES,
    nx,
    ny,
    h_mm: h,
    spacing_mm: spacing,
    half_mm: half,
    unit: s.units,
    tbase: s.time_base,
    link: { ...st.link },
    link_pill: linkPill,
    mode_pill: ["BOARD · SENSOR OUTPUT", "ok"],
    run_pill: runPill,
    paused: st.paused,
    recording: st.recording,
    fresh,
    running: counting && fresh,
    frames_total: st.framesTotal,
    bad_frames: 0,
    sensors,
    kpis: {
      peak_mm: peak,
      mean_mm: mean,
      occ_pct: cells ? (100 * occupied) / cells : 0,
      vol_mm3: volMm3,
      flow_mm3s: flow,
      xsec_mm2: xsec,
      profile_mm2: profileMm2,
      texts: {
        peak: peak.toFixed(0),
        mean: mean.toFixed(0),
        occupied: (cells ? (100 * occupied) / cells : 0).toFixed(1),
        volume: fmtCompact(volMm3 / 1e6, 4),
        flow: flowText,
        profile: fmtSig(profileMm2 / 100, 4),
      },
      volume_row: volumeRow,
    },
    belt: {
      flow: tile("FLOW", flowText, flowLabel, "ink", flowSub[0], flowSub[1]),
      total: tile(
        "TOTAL  since " + hhmm(st.sinceMs),
        fmtCompact(st.totalMm3 / 1e6, 4),
        "L",
        "ink",
        `${hms(st.liveS)} live`,
        "muted",
      ),
      direction: tile("DIRECTION", "▲ FORWARD", "", "ink", "along the belt (▲ arrow)", "muted"),
      speed: tile("MEASURED SPEED", spdText, speedLabel, "ink", spdSub[0], spdSub[1]),
      centre: centreTile,
      differs,
      spd_text: spdText,
      var_text: "",
    },
    speed: {
      mode: s.speed_mode,
      used_mms: used,
      manual_mms: s.speed,
      live: null,
      meas_mms: meas,
      label: speedLabel,
      axis: "y",
      direction: "▲ FORWARD",
      motion_fresh: true,
      no_speed_text: noSpeed,
    },
    track,
    totals: {
      total_mm3: st.totalMm3,
      live_s: st.liveS,
      since_wall_ms: st.sinceMs,
      minute_vol_mm3: st.minuteMm3,
    },
    density_kgm3: s.density,
    filter: {
      on: st.filter.on,
      max_h_mm: st.filter.max_h_mm,
      spike_mm: st.filter.spike_mm,
      confirm: st.filter.confirm,
      fill: s.fill_mode,
      around: s.fill_around,
      counter: [
        `OUTLIERS   too high 0${SEP}lone ${st.lone}${SEP}now 1.0/s${SEP}${st.filter.on ? "removed" : "filter OFF, not removed"}`,
        "warn",
      ],
      labels: {
        max_h: `MAX HEIGHT  ${st.filter.max_h_mm.toFixed(0)} mm`,
        spike: `SPIKE  > ${st.filter.spike_mm.toFixed(0)} mm`,
        confirm: `CONFIRM  ${st.filter.confirm}`,
        fill: `FILL  ${s.fill_mode} → ${fillSquare}×${fillSquare}`,
      },
    },
    tare: {
      on: s.tare_on,
      exists: st.tareExists,
      test: tareTest,
      log: st.tareLog.length ? [...st.tareLog] : [...TARE_HELP],
      tab_text: tabText,
      per_sensor: Array.from({ length: N }, (_, i): [string, string] => [
        `S${i + 1}  TARE ${RES}×${RES}`,
        st.tareExists ? `avg ${h.toFixed(0)} mm` : "not set",
      ]),
    },
    warnings: {
      blocked: null,
      track: trackWarning,
      footer,
      active,
    },
    overlay: null,
    subtitle_3d:
      `belt ${h} mm${SEP}spacing ${spacing} mm${SEP}footprint ${foot} × ${foot} mm per sensor` +
      `${SEP}${RES}×${RES} zones → ${ny}×${nx} mesh${SEP}${tareText}`,
    raw_lines: rawLines(raw),
    palette: s.palette,
    range: { lo_mm: s.range[0], hi_mm: s.range[1], auto: s.range_auto },
    avg_used: Array.from({ length: N }, () => s.avg_samples),
    arrays: arrays.map(([name, a]): ArrayDesc => ({
      name,
      kind: a instanceof Float32Array ? 1 : 2,
      count: a.length,
    })),
  };
  return encodeSnapshot(head, arrays);
}

/** The belt tracking for the load centre `offset` (mm from the reference; null: no load). */
function trackHead(offset: number | null, max: number, wobble: number, ref: number): SnapshotHead["track"] {
  if (offset === null) {
    return { state: "none", offset_mm: null, pp_mm: null, ref_mm: ref, max_mm: max, wobble_mm: wobble, text: "no load" };
  }
  const side = offset > 0 ? "right" : "left";
  const wander = Math.abs(offset) > max;
  const text = wander
    ? `BELT WANDER ${Math.abs(offset).toFixed(0)} mm ${side}`
    : Math.abs(offset) < 1
      ? "centred"
      : `${offset > 0 ? "+" : "−"}${Math.abs(offset).toFixed(0)} mm ${side}`;
  return {
    state: wander ? "wander" : "ok",
    offset_mm: offset,
    pp_mm: 16,
    ref_mm: ref,
    max_mm: max,
    wobble_mm: wobble,
    text,
  };
}

/** The RAW DATA terminal's last lines for the distances `raw`. */
function rawLines(raw: Float32Array): string[] {
  const lines: string[] = [];
  for (let sn = 0; sn < N; sn++) {
    lines.push(" SENSOR MATRIX ", `Sensor ${sn + 1} results:`);
    for (let r = 0; r < RES; r++) {
      let line = "";
      for (let c = 0; c < RES; c++) line += `${String(raw[sn * RES * RES + r * RES + c]).padStart(5)} `;
      lines.push(line);
    }
  }
  lines.splice(0, lines.length - RAW_LINES);
  return lines;
}

// ---- Windows ----

function spikeData(st: MockState, t: number): SpikeData {
  const f = st.filter;
  const rnd = noise(Math.floor(t));
  const hits = () => Array.from({ length: RES * RES }, () => Math.max(0, Math.round(4 * rnd())));
  const heat = Array.from({ length: N }, (_, i) => {
    const h = hits();
    return {
      sensor: i + 1,
      res: RES,
      hits: h,
      max_text: `max ${Math.max(...h)} in one zone`,
      text: `${st.framesTotal / N} frames${SEP}0.05 %\ntoo high 0${SEP}lone ${Math.round(st.lone / N)}`,
    };
  });
  const bins = (n: number) => ({
    x: Array.from({ length: n }, (_, i) => i * 20 + 10),
    y: Array.from({ length: n }, (_, i) => (i % 3 === 0 ? i + 1 : null)),
  });
  return {
    tiles: [
      { name: "ZONES CHECKED", value: withCommas(String(st.framesTotal * RES * RES)), hint: `${st.framesTotal} frames since ${new Date(localMs()).toISOString().substring(11, 19)}`, tone: "ink" },
      { name: "TOO HIGH", value: "0", hint: "above MAX HEIGHT", tone: "ink" },
      { name: "LONE SPIKES", value: String(st.lone), hint: "above all neighbours", tone: st.lone > 0 ? "bad" : "ink" },
      { name: "CONFIRMED REAL", value: "0", hint: "lone, but repeated", tone: "ink" },
      { name: "OUTLIER SHARE", value: "0.05", hint: `% of zones${SEP}${f.on ? "removed" : "filter OFF"}`, tone: "ink" },
      { name: "RIGHT NOW", value: "1.0", hint: "outliers / s, last 5 s", tone: "ink" },
    ],
    heatmaps: heat,
    vmax: Math.max(1, ...heat.flatMap((m) => m.hits)),
    history: {
      x: Array.from({ length: 120 }, (_, i) => i - 119),
      high: Array.from({ length: 120 }, () => 0),
      lone: Array.from({ length: 120 }, (_, i) => (i % 7 === 0 ? 1 : 0)),
    },
    excess: bins(20),
    excess_line: { x: f.spike_mm, label: `  SPIKE ${f.spike_mm.toFixed(0)} mm${f.on ? "  →  removed" : ""}` },
    heights: bins(40),
    heights_range: [0, st.settings.belt_height],
    heights_line: { x: f.max_h_mm, label: `MAX HEIGHT ${f.max_h_mm.toFixed(0)} mm  ` },
    subtitle:
      `counted on every frame, also while the filter is OFF${SEP}filter ${f.on ? "ON" : "OFF"}` +
      `${SEP}MAX HEIGHT ${f.max_h_mm.toFixed(0)} mm${SEP}SPIKE ${f.spike_mm.toFixed(0)} mm${SEP}CONFIRM ${f.confirm}`,
    note: "",
  };
}

/** The load centre as the tracking writes it: "+12 mm right", "−20 mm left", "centred". */
function centreText(mm: number): string {
  if (!Number.isFinite(mm)) return "no load";
  if (Math.abs(mm) < 1) return "centred";
  return `${mm > 0 ? "+" : "−"}${Math.abs(mm).toFixed(0)} mm ${mm > 0 ? "right" : "left"}`;
}

function dashboardData(st: MockState, asked: string): DashboardData {
  const s = st.settings;
  const kinds = {
    hour: { bucket: "minute", step: 60_000, count: 60, desc: "last 60 minutes" },
    day: { bucket: "hour", step: 3_600_000, count: 24, desc: "last 24 hours" },
    week: { bucket: "day", step: 86_400_000, count: 7, desc: "last 7 days" },
    month: { bucket: "day", step: 86_400_000, count: 31, desc: "last 31 days" },
  } as const;
  const range = asked in kinds ? (asked as keyof typeof kinds) : "day";
  const k = kinds[range];
  const end = Math.floor(localMs() / k.step) * k.step;
  let cum = 0;
  const buckets = Array.from({ length: k.count }, (_, i) => {
    const vol = (k.step / 60_000) * (30 + 20 * Math.sin(i / 3)) * (i % 11 === 5 ? 0 : 1);
    cum += vol;
    return { start_ms: end - (k.count - 1 - i) * k.step, vol, cum };
  });
  const tb = s.time_base === "min" ? 60 : 3600;
  const minutes = Array.from({ length: 600 }, (_, i) => (i - 599) / 60);
  const lim = s.track_max;
  const measured = fmtSig(BOX_SPEED_MMS * tb, 4);
  const differs = s.speed > 0 && Math.abs(BOX_SPEED_MMS - s.speed) > 0.15 * s.speed;
  const speedSub = `measured ${measured}${differs ? `${SEP}DIFFERS` : ""}`;
  const speedTone: Tone = differs ? "bad" : "muted";
  return {
    range,
    bucket: k.bucket,
    step_ms: k.step,
    chart_title: `VOLUME PER ${k.bucket.toUpperCase()}  (L)`,
    chart_sub: `${k.desc}${SEP}bars: L per ${k.bucket}${SEP}line: cumulative L, right axis`,
    vname: "L",
    buckets,
    tiles: [
      { name: "FLOW NOW", value: "41,300", unit: `L/${s.time_base}`, tone: "ink", sub: `at ${fmtPlain(s.speed * tb, 5)} mm/${s.time_base}`, sub_tone: "muted" },
      { name: "THIS HOUR", value: "512.4", unit: "L", tone: "ink", sub: "since 10:00", sub_tone: "muted" },
      { name: "TODAY", value: "4,120", unit: "L", tone: "ink", sub: "since midnight", sub_tone: "muted" },
      { name: "TOTAL", value: fmtCompact(st.totalMm3 / 1e6, 4), unit: "L", tone: "ink", sub: `${hms(st.liveS)} live`, sub_tone: "muted" },
      { name: "BELT SPEED", value: fmtPlain(s.speed * tb, 5) || "—", unit: `mm/${s.time_base}`, tone: "ink", sub: speedSub, sub_tone: speedTone },
      { name: "DIRECTION", value: "▲ FORWARD", unit: "", tone: "ink", sub: "along the belt (▲ arrow)", sub_tone: "muted" },
      { name: "LOAD CENTRE", value: Number.isFinite(st.centreMm) ? `${st.centreMm >= 0 ? "+" : "−"}${Math.abs(Math.round(st.centreMm))}` : "—", unit: "mm", tone: "ink", sub: `swing ±8${SEP}limit ${s.track_wobble}`, sub_tone: "muted" },
    ],
    trends: {
      minutes,
      flow: minutes.map((m) => 41_000 + 2_000 * Math.sin(m)),
      offset: minutes.map((m) => -20 + 8 * Math.sin((2 * Math.PI * m * 60) / 20)),
      speed: minutes.map(() => BOX_SPEED_MMS * tb),
      vset: s.speed * tb,
      lim,
    },
    gauge: {
      offset: st.centreMm - s.track_ref,
      pp: 16,
      lim,
      reach: lim * 1.5,
      state: "ok",
      marker_tone: "ok",
      band_tone: "accent",
      text: `tracking OK${SEP}${centreText(st.centreMm)}${SEP}swing ±8 mm`,
      tone: "ok",
    },
    status: {
      state: st.paused ? [`PAUSED${SEP}the total is not counting`, "warn"] : [`LIVE${SEP}counting`, "ok"],
      rows: [
        ["BELT SPEED", `MANUAL${SEP}${fmtPlain(s.speed * tb, 5)} mm/${s.time_base}${SEP}measured ${fmtSig(BOX_SPEED_MMS * tb, 4)}`],
        ["DIRECTION", `▲ FORWARD${SEP}along the belt (▲ arrow)`],
        ["DENSITY", `not set${SEP}no mass figures`],
        ["LOAD CENTRE", `${centreText(st.centreMm)}${SEP}swing ±8 mm`],
        ["LIMITS", `wander ${s.track_max}${SEP}wobble ${s.track_wobble} mm`],
        ["TOTAL", `since ${hhmm(st.sinceMs)}${SEP}${hms(st.liveS)} live`],
        ["LOG", `1,440 minutes${SEP}mining_sentry.db`],
      ],
    },
    subtitle: `${k.desc}${SEP}trends: last 10 minutes${SEP}UNITS ${s.units}${SEP}${s.time_base === "min" ? "PER MIN" : "PER HOUR"}`,
    note: "",
  };
}

function exportData(st: MockState, asked: string): ExportData {
  const titles = {
    reset: "SINCE RESET",
    hour: "LAST HOUR",
    today: "TODAY",
    "24h": "LAST 24 H",
    all: "ALL LOGGED",
  } as const;
  const labels = {
    reset: "since RESET TOTAL",
    hour: "the last 60 minutes",
    today: "since midnight",
    "24h": "the last 24 hours",
    all: "the whole volume log",
  } as const;
  const period = asked in titles ? (asked as keyof typeof titles) : "reset";
  const title = titles[period];
  return {
    period,
    title,
    label: labels[period],
    line1: `${title}${SEP}${new Date(st.sinceMs).toISOString().substring(0, 16).replace("T", " ")}  →  ${hhmm(localMs())}${SEP}1 minutes with data`,
    line2: `${fmtSig(st.totalMm3 / 1e6, 4)} L${SEP}no density${SEP}${hms(st.liveS)} live${SEP}mean flow 41,300 L/h${SEP}tracking OK`,
    running: true,
    recording: st.recording ? `●  tof_rec${SEP}0 frames${SEP}0:00:00${SEP}0.0 MB` : "off",
    recording_on: st.recording,
    export_dir: "C:\\MiningSentry\\exports",
  };
}
