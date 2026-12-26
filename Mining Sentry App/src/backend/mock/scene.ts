// The simulated belt of the mock: a box running along the belt under three sensors, the
// surface they see and the snapshot head the engine would publish for it.

import { encodeSnapshot } from "../encode";
import type { ArrayDesc, EventHead, SensorHead, Settings, SnapshotHead, Tile, Tone, Warning } from "../types";
import { fmtCompact, fmtFixed, fmtSig, g6, withSeparators } from "../../lib/format";
import {
  TBASE,
  UNITS,
  type Unit,
  flowLabel,
  fmtIn,
  speedLabel,
  speedText,
  uflow,
  ulen,
  uvol,
} from "../../lib/units";
import { BAUD } from "../../lib/serial";

export const RATE_HZ = 15;
export const N = 3;
export const RES = 8;
const MESH_PER_ZONE = 4;
const FOV_DEG = 45;
const DEADBAND_MM = 15;
/** The box on the belt: its speed along the belt and its size (mm). */
export const BOX_SPEED_MMS = 260;
const BOX_WIDTH_MM = 250;
const BOX_LENGTH_MM = 300;
const BOX_HEIGHT_MM = 360;
const RAW_LINES = 12;
/** The short trends of the load and the flow cover this many seconds. */
const SPARK_S = 180;
export const DOT = " · ";
export const SEP = "  ·  ";

/** The settings of the mock: the file's defaults with the box's speed typed in. */
function defaultSettings(): Settings {
  return {
    units: "mm",
    palette: "AUTO",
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
    theme: "system",
    retention_days: 30,
    site_name: "",
    total_since: null,
    daily_reset: null,
    daily_reset_since: null,
    settings_version: 2,
  };
}

/** Seconds as "h:mm:ss". */
export function hms(s: number): string {
  const t = Math.floor(s);
  const mm = String(Math.floor(t / 60) % 60).padStart(2, "0");
  const ss = String(t % 60).padStart(2, "0");
  return `${Math.floor(t / 3600)}:${mm}:${ss}`;
}

/** An instant (Unix ms) on the local clock as "2026-12-24T09:02:07". */
export function localIso(ms: number): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, "0");
  const day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  return `${day}T${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

/** An instant (Unix ms) on the local clock as "hh:mm". */
export function hhmm(ms: number): string {
  return localIso(ms).substring(11, 16);
}

/** Now in Unix ms, as the engine stamps the local clock. */
export function localMs(): number {
  return Date.now();
}

function linspace(a: number, b: number, n: number): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = n === 1 ? a : a + ((b - a) * i) / (n - 1);
  return out;
}

/** A small repeatable noise source. */
export function noise(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32 - 0.5;
  };
}

export interface TareTest {
  start: number;
  seconds: number;
}

/** The mock's state: everything the commands change. */
export interface MockState {
  settings: Settings;
  paused: boolean;
  recording: boolean;
  link: { text: string; ok: boolean; demo: boolean; replay: boolean };
  filter: { on: boolean; max_h_mm: number; spike_mm: number; confirm: number };
  /** The tare distances, n·res² mm in view order (NaN = not set); null when none is set. */
  tare: Float32Array | null;
  /** Earlier tares, the newest last, for UNDO. */
  tareUndo: (Float32Array | null)[];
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
  /** The dashboard's note: what its last button did. */
  dashNote: string;
  /** The spike statistics count from this frame total and this local time (ms) on. */
  spikeFrom: number;
  spikeSinceMs: number;
  /** The spike monitor's note: what its last button did. */
  spikeNote: string;
  /** Per sensor: set aside. */
  aside: boolean[];
  /** The last events, the newest first. */
  events: EventHead[];
  /** When each warning in force began (local ms), by key. */
  warnSince: Record<string, number>;
}

/** The state at start: the live manual state on COM3. */
export function newMockState(): MockState {
  const start = localMs();
  return {
    settings: defaultSettings(),
    paused: false,
    recording: false,
    link: { text: `COM3${DOT}${BAUD}`, ok: true, demo: false, replay: false },
    filter: { on: true, max_h_mm: 680, spike_mm: 120, confirm: 3 },
    tare: null,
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
    dashNote: "",
    spikeFrom: 0,
    spikeSinceMs: localMs(),
    spikeNote: "",
    aside: Array.from({ length: N }, () => false),
    events: [
      { t_ms: start, kind: "source", text: `COM3${DOT}${BAUD}` },
      { t_ms: start - 26 * 60_000, kind: "tare", text: "tare saved → settings.json" },
      { t_ms: start - 95 * 60_000, kind: "total", text: "Total reset" },
    ],
    warnSince: {},
  };
}

/** The progress bar of a tare test is this many characters wide. */
const TARE_BAR = 24;

/** Whether a tare is set for any zone. */
export function tareExists(st: MockState): boolean {
  return st.tare !== null && st.tare.some(Number.isFinite);
}

/**
 * What a tare test measures on the empty belt: the belt height give or take a few mm per zone,
 * the same every time.
 */
export function emptyBeltTare(h: number): Float32Array {
  const rnd = noise(RES);
  return Float32Array.from({ length: N * RES * RES }, () => Math.round((h + 12 * rnd()) * 10) / 10);
}

const TARE_HELP = [
  "Belt EMPTY -> set the time -> Take tare.",
  "Every zone's distance is averaged and saved;",
  "height = tare - distance from then on.",
];

/** The tare terminal as the engine publishes it: the log, the progress bar during a test, else the help. */
function tareLog(st: MockState, test: { progress: number; text: string } | null): string[] {
  if (test) {
    const k = Math.min(Math.round(test.progress * TARE_BAR), TARE_BAR);
    return [...st.tareLog, `[${"#".repeat(k)}${".".repeat(TARE_BAR - k)}] ${test.text}`];
  }
  return st.tareLog.length ? [...st.tareLog] : [...TARE_HELP];
}

/** One publication of the simulated belt: the snapshot bytes at time `t`. */
export function publish(st: MockState, seq: number, t: number, dt: number): Uint8Array {
  const s = st.settings;
  const unit = s.units;
  const len = (mm: number) => ulen(mm, unit);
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
  const sees = (i: number, x: number) => Math.abs(x - centres[i]) <= half + 1e-6;
  // What the sensors see, and of that what the ones not set aside do: only this is the surface.
  const seen = Array.from(xs, (x) => centres.some((_, i) => sees(i, x)));
  const covered = Array.from(xs, (x) => centres.some((_, i) => !st.aside[i] && sees(i, x)));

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

  const ground = new Float32Array(nx * ny);
  const surface = new Float32Array(nx * ny);
  const profile = new Float32Array(nx);
  for (let r = 0; r < ny; r++) {
    for (let c = 0; c < nx; c++) {
      ground[r * nx + c] = seen[c] ? height(xs[c], ys[r]) : Number.NaN;
      const v = covered[c] ? ground[r * nx + c] : Number.NaN;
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
  const exists = tareExists(st);
  const tareDist = st.tare ? Float32Array.from(st.tare) : new Float32Array(zones).fill(Number.NaN);
  const tareLive = st.tareTest ? emptyBeltTare(h) : new Float32Array(zones).fill(Number.NaN);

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
    // A sensor alone keeps its own volume; the groups leave out the ones set aside.
    const all = names.map((nm) => Number(nm.substring(1)) - 1);
    const idx = all.length === 1 ? all : all.filter((i) => !st.aside[i]);
    let colSum = 0;
    let cols = 0;
    for (let c = 0; c < nx; c++) {
      if (!idx.some((i) => Math.abs(xs[c] - centres[i]) <= half)) continue;
      cols += 1;
      for (let r = 0; r < ny; r++) colSum += ground[r * nx + c] || 0;
    }
    const v = cols ? colSum * dx * dy * (nx / cols) : 0;
    return [names.join("+"), v, uvol(v, unit)];
  });

  // Texts.
  const tbase = s.time_base;
  const vol = UNITS[unit].vol;
  const [, areaPer, areaDec] = UNITS[unit].area;
  const noSpeed = "set the belt speed";
  const tile = (caption: string, value: string, unitText: string, tone: Tone, sub: string, subTone: Tone): Tile => ({
    caption,
    value,
    unit: unitText,
    tone,
    sub,
    sub_tone: subTone,
  });
  const meas = BOX_SPEED_MMS;
  const differs = used > 0 && Math.abs(meas - used) > 0.15 * used;
  const flowText = used > 0 ? uflow(flow, unit, tbase) : "—";
  const flowSub: [string, Tone] =
    used <= 0
      ? [noSpeed, "warn"]
      : st.paused
        ? ["paused", "warn"]
        : [`at ${speedText(used, unit, tbase)} ${speedLabel(unit, tbase)}`, "muted"];
  const spdText = fmtSig((meas * TBASE[tbase]) / UNITS[unit].f, 4);
  const setText = speedText(s.speed, unit, tbase);
  const spdSub: [string, Tone] =
    used <= 0 ? ["no belt speed set", "muted"] : differs ? [`set ${setText}${SEP}DIFFERS`, "bad"] : [`set ${setText}`, "muted"];
  const track = trackHead(offset, s);
  const centreTile = tile(
    "LOAD CENTRE",
    offset === null ? "—" : `${offset >= 0 ? "+" : "−"}${len(Math.abs(offset))}`,
    unit,
    "ink",
    offset === null ? "no load" : `swing ±${len((track.pp_mm ?? 0) / 2)}${SEP}limit ${len(s.track_wobble)}`,
    "muted",
  );

  // Warnings in the engine's order; the footer shows a command's message first, then the
  // tracking warning, else the frame counts.
  const trackWarning = track.state === "wander" || track.state === "wobble" ? track.text : null;
  const active: Omit<Warning, "since_ms">[] = [];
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
  const wallMs = localMs();
  st.warnSince = Object.fromEntries(active.map((w) => [w.key, st.warnSince[w.key] ?? wallMs]));

  const fresh = true;
  const shares = sensorShares(xs, centres, half, st.aside);
  const sensors = Array.from({ length: N }, (_, i): SensorHead => ({
    rate_hz: RATE_HZ,
    age_s: 0.02,
    health: [`● ${fmtFixed(RATE_HZ, 1).padStart(4)} Hz`, "ok"],
    vol_mm3: volumeRow[i][1],
    peak_mm: Math.max(...zoneH.subarray(i * RES * RES, (i + 1) * RES * RES)),
    blocked: 0,
    blocked_s: 0,
    share_pct: shares[i],
    aside: st.aside[i],
    pos_text: positionText(i, centres[i], unit),
  }));
  const tareTest = st.tareTest
    ? (() => {
        const done = Math.min(t - st.tareTest.start, st.tareTest.seconds);
        return {
          progress: done / st.tareTest.seconds,
          text: `${fmtFixed(done, 1)} / ${g6(st.tareTest.seconds)} s`,
          running_means_in_arrays: true,
        };
      })()
    : null;
  const tabText = tareTest
    ? `TARE  ${Math.floor(100 * tareTest.progress)}%`
    : exists
      ? s.tare_on
        ? "TARE  ●"
        : "TARE  ○"
      : "TARE";
  const sq = `${2 * s.fill_around + 1}×${2 * s.fill_around + 1}`;
  const linkPill: [string, Tone] = [
    `${st.link.ok ? "●  " : "○  "}${st.link.text}`,
    st.link.ok ? (st.link.demo ? "warn" : "ok") : "bad",
  ];
  const runPill: [string, Tone] = st.paused ? ["○  PAUSED", "warn"] : st.recording ? ["●  REC", "bad"] : ["●  LIVE", "accent"];
  const foot = len(2 * half);
  const tareText = exists ? `tare ${RES}×${RES} ${s.tare_on ? "ON" : "OFF"}` : "no tare (flat belt)";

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
    ["spark_load", spark(volMm3, t)],
    ["spark_flow", spark(flow, t)],
  ];
  const head: SnapshotHead = {
    seq,
    t,
    wall_ms: wallMs,
    n: N,
    res: RES,
    nx,
    ny,
    h_mm: h,
    spacing_mm: spacing,
    half_mm: half,
    unit,
    tbase,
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
        peak: len(peak),
        mean: len(mean),
        occupied: fmtFixed(cells ? (100 * occupied) / cells : 0, 1),
        volume: uvol(volMm3, unit),
        flow: flowText,
        profile: withSeparators(fmtFixed(profileMm2 / areaPer, areaDec)),
      },
      volume_row: volumeRow,
    },
    belt: {
      flow: tile("FLOW", flowText, flowLabel(unit, tbase), "ink", flowSub[0], flowSub[1]),
      total: tile(
        "TOTAL  since " + hhmm(st.sinceMs),
        fmtCompact(st.totalMm3 / vol[1], 4),
        vol[0],
        "ink",
        `${hms(st.liveS)} live`,
        "muted",
      ),
      direction: tile("DIRECTION", "▲ FORWARD", "", "ink", "along the belt", "muted"),
      speed: tile("MEASURED SPEED", spdText, speedLabel(unit, tbase), "ink", spdSub[0], spdSub[1]),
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
      label: speedLabel(unit, tbase),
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
        max_h: `MAX HEIGHT  ${len(st.filter.max_h_mm)} ${unit}`,
        spike: `SPIKE  > ${len(st.filter.spike_mm)} ${unit}`,
        confirm: st.filter.confirm > 1 ? `CONFIRM  ${st.filter.confirm}` : "CONFIRM  off",
        fill: { hold: `FILL  hold → ${sq}`, avg: `FILL  avg ${sq}`, zero: "FILL  zero" }[s.fill_mode],
      },
    },
    tare: {
      on: s.tare_on,
      exists,
      test: tareTest,
      log: tareLog(st, tareTest),
      tab_text: tabText,
      per_sensor: Array.from({ length: N }, (_, i): [string, string] => {
        if (tareTest) return [`S${i + 1}  MEASURING`, tareTest.text];
        const own = Array.from(tareDist.subarray(i * RES * RES, (i + 1) * RES * RES)).filter(Number.isFinite);
        const mean = own.reduce((a, b) => a + b, 0) / own.length;
        return [
          `S${i + 1}  TARE ${RES}×${RES}${s.tare_on ? "" : "  OFF"}`,
          own.length ? `avg ${len(mean)} ${unit}` : "not set",
        ];
      }),
    },
    warnings: {
      blocked: null,
      track: trackWarning,
      footer,
      active: active.map((w) => ({ ...w, since_ms: st.warnSince[w.key] })),
    },
    overlay: null,
    header_subtitle:
      `${N} × VL53L8CX ${RES}×${RES}${SEP}inverted ranging: height = belt height − distance${SEP}TOF DEV BOARD v4.0`,
    subtitle_3d:
      `belt ${fmtIn(h, unit)} ${unit}${SEP}spacing ${fmtIn(spacing, unit)} ${unit}` +
      `${SEP}footprint ${foot} × ${foot} ${unit} per sensor` +
      `${SEP}${RES}×${RES} zones → ${ny}×${nx} mesh${SEP}${tareText}`,
    raw_lines: rawLines(raw),
    palette: s.palette,
    range: { lo_mm: s.range[0], hi_mm: s.range[1], auto: s.range_auto },
    avg_used: Array.from({ length: N }, () => s.avg_samples),
    site_name: s.site_name,
    events_recent: st.events,
    aside: st.aside,
    recording_frames: st.recording ? st.framesTotal : 0,
    arrays: arrays.map(([name, a]): ArrayDesc => ({
      name,
      kind: a instanceof Float32Array ? 1 : 2,
      count: a.length,
    })),
  };
  return encodeSnapshot(head, arrays);
}

/** Per sensor: its share (%) of the covered columns, split evenly where sensors overlap. */
function sensorShares(xs: Float32Array, centres: number[], half: number, aside: boolean[]): number[] {
  const parts = centres.map(() => 0);
  for (const x of xs) {
    const seen = centres.flatMap((c, i) => (!aside[i] && Math.abs(x - c) <= half + 1e-6 ? [i] : []));
    for (const i of seen) parts[i] += 1 / seen.length;
  }
  const sum = parts.reduce((a, b) => a + b, 0);
  return parts.map((p) => (sum > 0 ? (100 * p) / sum : 0));
}

/** Where a sensor sits across the belt: "left · x −300 mm". */
function positionText(i: number, x: number, unit: Unit): string {
  const side = i < (N - 1) / 2 ? "left" : i > (N - 1) / 2 ? "right" : "centre";
  return `${side}${DOT}x ${x < 0 ? "−" : ""}${withUnit(Math.abs(x), unit)}`;
}

/** A trend of the last seconds that ends at `value` and swings a little before. */
function spark(value: number, t: number): Float32Array {
  return Float32Array.from({ length: SPARK_S }, (_, k) => {
    const back = SPARK_S - 1 - k;
    return value * (1 + 0.15 * (Math.sin((t - back) / 9) - Math.sin(t / 9)));
  });
}

/** A length with the unit's name, as the tracking texts write it: "12 mm". */
function withUnit(mm: number, unit: Unit): string {
  return `${ulen(mm, unit)} ${unit}`;
}

/** The belt tracking for the load centre `offset` (mm from the reference; null: no load). */
export function trackHead(offset: number | null, s: Settings): SnapshotHead["track"] {
  const { track_max: max, track_wobble: wobble, track_ref: ref } = s;
  if (offset === null) {
    return { state: "none", offset_mm: null, pp_mm: null, ref_mm: ref, max_mm: max, wobble_mm: wobble, text: "no load" };
  }
  const side = offset > 0 ? "right" : "left";
  const wander = Math.abs(offset) > max;
  const dist = withUnit(Math.abs(offset), s.units);
  const text = wander
    ? `BELT WANDER ${dist} ${side}`
    : Math.abs(offset) < 1
      ? "centred"
      : `${offset > 0 ? "+" : "−"}${dist} ${side}`;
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
