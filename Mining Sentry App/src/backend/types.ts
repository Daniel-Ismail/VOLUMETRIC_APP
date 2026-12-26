// The contract between the interface and the app's backend: the snapshot head as the
// backend encodes it, the replies of the commands and the backend itself.

import type { PaletteSetting } from "../lib/palette";

/** The colour of a text: ink, muted, ok, warn, bad or accent. */
export type Tone = "ink" | "muted" | "ok" | "warn" | "bad" | "accent";

/** A text and its colour. */
export type Toned = [text: string, tone: Tone];

/** One array of the snapshot, as `head.arrays` lists it. */
export interface ArrayDesc {
  name: string;
  /** 1 = f32, 2 = u8. */
  kind: 1 | 2;
  count: number;
}

/** The connection: "COM3 · 921600", "NOT CONNECTED", "DEMO · simulated belt", ... */
export interface LinkState {
  text: string;
  /** Frames can arrive. */
  ok: boolean;
  demo: boolean;
  replay: boolean;
}

/** Frame rate, age, card status and figures of one sensor. */
export interface SensorHead {
  rate_hz: number;
  /** Seconds since its last frame; null before the first. */
  age_s: number | null;
  /** "● 15.0 Hz", "● NO DATA 3s", "○ no data". */
  health: Toned;
  /** Volume it sees on its own (mm³). */
  vol_mm3: number;
  peak_mm: number;
  /** Its blocked zones. */
  blocked: number;
  /** How long its longest-blocked zone has been so (s), 0 without one. */
  blocked_s: number;
  /** Its share of the fused surface (%). */
  share_pct: number;
  /** Left out of the surface and of every figure except its own. */
  aside: boolean;
  /** "left · x −300 mm". */
  pos_text: string;
}

/** The key-figure strip as the viewer writes it. */
export interface KpiTexts {
  peak: string;
  mean: string;
  occupied: string;
  volume: string;
  /** "—" while no belt speed is in force. */
  flow: string;
  profile: string;
}

/** The key figures of the last render. */
export interface KpiHead {
  peak_mm: number;
  mean_mm: number;
  occ_pct: number;
  vol_mm3: number;
  flow_mm3s: number;
  xsec_mm2: number;
  profile_mm2: number;
  texts: KpiTexts;
  /** Per sensor combination: name ("S1", "S1+S2", ...), volume (mm³), its text. */
  volume_row: [name: string, vol_mm3: number, text: string][];
}

/** One tile of the BELT panel. */
export interface Tile {
  caption: string;
  value: string;
  unit: string;
  tone: Tone;
  sub: string;
  sub_tone: Tone;
}

/** The BELT panel. */
export interface BeltHead {
  flow: Tile;
  total: Tile;
  direction: Tile;
  speed: Tile;
  centre: Tile;
  differs: boolean;
  spd_text: string;
  var_text: string;
}

/** The belt speed. */
export interface SpeedHead {
  mode: "manual" | "board" | "sensors";
  /** The speed the flow is counted with (mm/s). */
  used_mms: number;
  /** The typed speed (mm/s). */
  manual_mms: number;
  /** The selected source's reading: speed and spread (mm/s). */
  live: [speed_mms: number, spread_mms: number] | null;
  /** The speed measured from the load's movement while that measurement is fresh. */
  meas_mms: number | null;
  label: string;
  axis: "x" | "y";
  /** "▲ FORWARD", "■ STOPPED", "—". */
  direction: string;
  motion_fresh: boolean;
  /** Why nothing is counted while the speed in force is 0. */
  no_speed_text: string;
}

/** The belt tracking. */
export interface TrackHead {
  state: "none" | "ok" | "wander" | "wobble";
  offset_mm: number | null;
  pp_mm: number | null;
  ref_mm: number;
  max_mm: number;
  wobble_mm: number;
  /** "centred", "+12 mm right", "BELT WANDER 60 mm left", "no load", ... */
  text: string;
}

/** The counted total. */
export interface TotalsHead {
  total_mm3: number;
  live_s: number;
  /** When the total was last reset (Unix ms; shown in local time). */
  since_wall_ms: number;
  /** Volume of the running minute so far (mm³). */
  minute_vol_mm3: number;
}

/** The labels of the filter controls. */
export interface FilterLabels {
  max_h: string;
  spike: string;
  confirm: string;
  fill: string;
}

/** The outlier filter. */
export interface FilterHead {
  on: boolean;
  max_h_mm: number;
  spike_mm: number;
  confirm: number;
  fill: "hold" | "avg" | "zero";
  around: number;
  /** The outlier counter line. */
  counter: Toned;
  labels: FilterLabels;
}

/** A running tare test. */
export interface TareTestHead {
  /** 0 to 1. */
  progress: number;
  /** "2.4 / 5 s", "31 / 75 frames". */
  text: string;
  /** The `tare_live` array holds the running means. */
  running_means_in_arrays: boolean;
}

/** The tare. */
export interface TareHead {
  on: boolean;
  /** A tare is set for the resolution in use. */
  exists: boolean;
  test: TareTestHead | null;
  /** The tare terminal. */
  log: string[];
  /** The TARE tab button. */
  tab_text: string;
  /** Per sensor: the matrix title and its right-hand text. */
  per_sensor: [title: string, text: string][];
}

/**
 * One warning in force. Its key stays the same while the warning lasts, though its text may
 * change ("BELT WANDER 61 mm left", then "62 mm left"): "no-data:1", "blocked:2", "blocked",
 * "dirty:2", "dirty", "wander", "wobble", "differs", "no-speed".
 */
export interface Warning {
  key: string;
  /** As its card shows it; the no-speed line keeps its double-spaced "  ·  ". */
  text: string;
  tone: Tone;
  /** When it began (Unix ms; shown in local time); in every snapshot of the backend. */
  since_ms: number;
}

/** Something that happened: a tare test, a total reset, a recording, ... */
export interface EventHead {
  /** Unix ms; shown in local time. */
  t_ms: number;
  kind: "tare" | "total" | "source" | "recording" | "settings" | "export" | "sensor";
  text: string;
}

/** The warnings in force. */
export interface WarningsHead {
  /** Blocked zones or a dirty window. */
  blocked: string | null;
  /** Belt wander or wobble. */
  track: string | null;
  /** The footer line. */
  footer: Toned;
  /** Every warning in force; each new key is toasted. */
  active: Warning[];
}

/** The colour range of the height views. */
export interface RangeHead {
  lo_mm: number;
  /** null: the belt height. */
  hi_mm: number | null;
  auto: boolean;
}

/** Everything of a snapshot but its arrays, field for field as the backend writes it. */
export interface SnapshotHead {
  seq: number;
  /** Seconds on the app's steady clock. */
  t: number;
  /** Unix ms; shown in local time. */
  wall_ms: number;
  n: number;
  res: number;
  nx: number;
  ny: number;
  h_mm: number;
  spacing_mm: number;
  /** Half the footprint of one sensor (mm). */
  half_mm: number;
  unit: string;
  tbase: "min" | "h";
  link: LinkState;
  link_pill: Toned;
  mode_pill: Toned;
  run_pill: Toned;
  paused: boolean;
  recording: boolean;
  fresh: boolean;
  running: boolean;
  frames_total: number;
  bad_frames: number;
  sensors: SensorHead[];
  kpis: KpiHead;
  belt: BeltHead;
  speed: SpeedHead;
  track: TrackHead;
  totals: TotalsHead;
  density_kgm3: number | null;
  filter: FilterHead;
  tare: TareHead;
  warnings: WarningsHead;
  /** The message over the 3D view. */
  overlay: string | null;
  /** The line about the device: the sensors, how they measure, the board. */
  header_subtitle: string;
  subtitle_3d: string;
  /** The RAW DATA terminal. */
  raw_lines: string[];
  /** The palette setting; AUTO is resolved where a palette is drawn. */
  palette: PaletteSetting;
  range: RangeHead;
  /** Per sensor: frames the AVG view averages. */
  avg_used: number[];
  /** The site's name, empty when not set. */
  site_name: string;
  /** The last events, the newest first, at most 8. */
  events_recent: EventHead[];
  /** Per sensor: set aside. */
  aside: boolean[];
  /** Frames written by the running recording, 0 without one. */
  recording_frames: number;
  arrays: ArrayDesc[];
}

/**
 * A decoded snapshot: the head, with its arrays by name (surface, profile, xs, ys, zone_h,
 * raw, avg, tare_dist, tare_live, spark_load and spark_flow as f32; removed and blocked as u8).
 */
export interface Snapshot extends Omit<SnapshotHead, "arrays"> {
  arrays: Record<string, Float32Array | Uint8Array>;
}

/** The app's backend: the Tauri app, or the mock in a plain browser. */
export interface Backend {
  /** The latest snapshot's bytes, or the 16-byte empty frame when nothing is newer than `since`. */
  snapshot(since: bigint | number): Promise<Uint8Array | null>;
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
  /** Calls `cb` with each payload of `event`; the returned function stops listening. */
  listen(event: string, cb: (payload: unknown) => void): () => void;
  /**
   * Asks for one file with one of `extensions`, offered under `filterName` (else the title);
   * null when the dialog is cancelled.
   */
  pickFile(opts: { title: string; extensions: string[]; filterName?: string }): Promise<string | null>;
}

/** The app and its folders (`app_info`). */
export interface AppInfo {
  version: string;
  exe_dir: string;
  data_dir: string;
  exports_dir: string;
  /** The data folder is the fallback in the user's local app data. */
  fallback: boolean;
  log_path: string;
  webview2_version: string | null;
  engine_bundled: boolean;
  /** "0.1.0 release". */
  build: string;
  /** The database is open; false when it could not be opened and nothing is stored. */
  store_ok: boolean;
  /** Size of the owner's data files under the data folder (bytes), without the browser profile. */
  data_bytes: number;
  /** Baud rate of a serial port. */
  baud: number;
}

/** A column of the data page, as the backend's catalogue lists it. */
export interface DataColumn {
  key: string;
  title: string;
  /** A flag is 0 or 1. */
  kind: "time" | "number" | "count" | "text" | "flag";
  /** The stored unit. */
  measure: "none" | "mm3" | "mm3s" | "m3" | "t" | "mms" | "mm" | "pct" | "hz" | "s";
  /** How the column is totalled. */
  agg: "none" | "sum" | "mean" | "max" | "count";
}

/** A tab of the data page. */
export type DataTab = "seconds" | "minutes" | "hours" | "days" | "events" | "warnings" | "recordings";

/** A condition on one column; "in" takes a list. */
export interface DataFilter {
  column: string;
  op: "min" | "max" | "contains" | "in";
  value: unknown;
}

/** What `data_query`, `data_count`, `data_totals` and `data_export_csv` take as `q`. */
export interface DataQuery {
  tab: DataTab;
  /** Local time "2026-12-23T10:00:00", inclusive. */
  from?: string;
  /** The same, exclusive; a minute, hour or day it falls within is included. */
  to?: string;
  sort?: [string, "asc" | "desc"];
  filters?: DataFilter[];
  offset?: number;
  /** 1 to 1000, 500 when not given. */
  limit?: number;
}

/** One page of rows (`data_query`): one value per column, in the stored units. */
export interface DataPage {
  columns: DataColumn[];
  rows: (string | number | null)[][];
}

/** The settings file's record: the viewer's keys, then the app's own from `theme` on. */
export interface Settings {
  units: "mm" | "cm" | "m" | "in" | "ft";
  palette: PaletteSetting;
  /** Colour range [lo, hi] in mm; hi null is the belt height. */
  range: [lo: number, hi: number | null];
  range_auto: boolean;
  tare_on: boolean;
  raw_view: "raw" | "avg";
  avg_samples: number;
  fill_mode: "hold" | "avg" | "zero";
  fill_around: number;
  /** Seconds ("s") or frames per sensor ("f"). */
  tare_duration: [value: number, mode: "s" | "f"];
  belt_height: number;
  spacing: number;
  /** Typed belt speed (mm/s); 0 is not set. */
  speed: number;
  speed_mode: "manual" | "board" | "sensors";
  time_base: "min" | "h";
  /** kg/m³; null shows no mass figures. */
  density: number | null;
  track_max: number;
  track_wobble: number;
  track_ref: number;
  /** The tare matrices; only the tare commands change them. */
  tare: Record<string, unknown>;
  theme: "dark" | "light" | "system";
  retention_days: number;
  /** The site's name, at most 64 characters, empty when not set. */
  site_name: string;
  /** Local time "2026-12-23T10:00:00" the total counts from; only the engine changes it. */
  total_since: string | null;
  /** Local time "HH:MM" of the daily reset of the total; null resets by hand only. */
  daily_reset: string | null;
  /** Local time from which that time counts, set when it is chosen; only the engine changes it. */
  daily_reset_since: string | null;
  settings_version: number;
}

/** The reply of `settings_set`: the settings now and the keys not taken. */
export interface SettingsReply {
  settings: Settings;
  rejected: string[];
}

/** One serial port (`ports_list`). */
export interface PortEntry {
  device: string;
  description: string;
}

/** A tile of the dashboard. */
export interface DashboardTile {
  name: string;
  value: string;
  unit: string;
  tone: Tone;
  sub: string;
  sub_tone: Tone;
}

/** The dashboard's figures (`dashboard_data`). */
export interface DashboardData {
  range: "hour" | "day" | "week" | "month";
  bucket: string;
  step_ms: number;
  chart_title: string;
  chart_sub: string;
  vname: string;
  buckets: { start_ms: number; vol: number; cum: number }[];
  tiles: DashboardTile[];
  trends: {
    minutes: number[];
    flow: (number | null)[];
    offset: (number | null)[];
    speed: (number | null)[];
    vset: number;
    lim: number;
  };
  gauge: {
    offset: number | null;
    pp: number;
    lim: number;
    reach: number;
    state: string;
    marker_tone: Tone;
    band_tone: Tone;
    text: string;
    tone: Tone;
  };
  status: {
    state: Toned;
    rows: [label: string, text: string][];
  };
  subtitle: string;
  note: string;
}

/** A tile of the spike monitor. */
export interface SpikeTile {
  name: string;
  value: string;
  hint: string;
  tone: Tone;
}

/** One sensor's heat map of outlier hits. */
export interface SpikeHeatmap {
  sensor: number;
  res: number;
  /** Hits per zone, row-major. */
  hits: number[];
  max_text: string;
  text: string;
}

/** A histogram: bin centres (mm) and counts, null for an empty bin. */
export interface SpikeBins {
  x: number[];
  y: (number | null)[];
}

/** The spike monitor's figures (`spike_data`). */
export interface SpikeData {
  tiles: SpikeTile[];
  heatmaps: SpikeHeatmap[];
  vmax: number;
  /** The last 120 seconds: x from −119 to 0, too-high and lone counts per second. */
  history: { x: number[]; high: number[]; lone: number[] };
  excess: SpikeBins;
  excess_line: { x: number; label: string };
  heights: SpikeBins;
  heights_range: [number, number];
  heights_line: { x: number; label: string };
  subtitle: string;
  note: string;
}

/** The export window's figures (`export_data`). */
export interface ExportData {
  period: "reset" | "hour" | "today" | "24h" | "all";
  title: string;
  label: string;
  line1: string;
  line2: string;
  running: boolean;
  recording: string;
  recording_on: boolean;
  export_dir: string;
}

/** The payload of the `toast` event. */
export interface ToastEvent {
  text: string;
  tone: Tone;
  ms: number;
}
