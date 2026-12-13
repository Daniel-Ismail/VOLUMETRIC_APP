// The data of the mock's secondary windows: the spike monitor, the dashboard and the export
// window, in the shapes the engine's builders give them.

import type { DashboardData, ExportData, SpikeData, Tone } from "../types";
import { fmtCompact, fmtFixed, fmtSig, withSeparators } from "../../lib/format";
import { TBASE, UNITS, flowLabel, speedLabel, speedText, ulen } from "../../lib/units";
import { BOX_SPEED_MMS, N, RES, SEP, type MockState, hhmm, hms, localMs, noise, trackHead } from "./scene";

export function spikeData(st: MockState, t: number): SpikeData {
  const f = st.filter;
  const rnd = noise(Math.floor(t));
  // Counted since the last reset: nothing is found before a frame arrives.
  const frames = st.framesTotal - st.spikeFrom;
  const zones = frames * RES * RES;
  const share = zones > 0 ? (100 * st.lone) / zones : 0;
  const hits = () => Array.from({ length: RES * RES }, () => (frames > 0 ? Math.max(0, Math.round(4 * rnd())) : 0));
  // Each sensor sees a third of the frames and of the lone spikes.
  const sensorFrames = Math.round(frames / N);
  const sensorLone = Math.round(st.lone / N);
  const sensorShare = sensorFrames > 0 ? (100 * sensorLone) / (sensorFrames * RES * RES) : 0;
  const heat = Array.from({ length: N }, (_, i) => {
    const h = hits();
    return {
      sensor: i + 1,
      res: RES,
      hits: h,
      max_text: `max ${Math.max(...h)} in one zone`,
      text: `${withSeparators(String(sensorFrames))} frames${SEP}${fmtFixed(sensorShare, 2)} %\ntoo high 0${SEP}lone ${sensorLone}`,
    };
  });
  const bins = (n: number) => ({
    x: Array.from({ length: n }, (_, i) => i * 20 + 10),
    y: Array.from({ length: n }, (_, i) => (frames > 0 && i % 3 === 0 ? i + 1 : null)),
  });
  const spike = fmtFixed(f.spike_mm, 0);
  const maxH = fmtFixed(f.max_h_mm, 0);
  return {
    tiles: [
      { name: "ZONES CHECKED", value: withSeparators(String(zones)), hint: `${withSeparators(String(frames))} frames since ${new Date(st.spikeSinceMs).toISOString().substring(11, 19)}`, tone: "ink" },
      { name: "TOO HIGH", value: "0", hint: "above MAX HEIGHT", tone: "ink" },
      { name: "LONE SPIKES", value: withSeparators(String(st.lone)), hint: "above all neighbours", tone: st.lone > 0 ? "bad" : "ink" },
      { name: "CONFIRMED REAL", value: "0", hint: "lone, but repeated", tone: "ink" },
      { name: "OUTLIER SHARE", value: fmtFixed(share, 2), hint: `% of zones${SEP}${f.on ? "removed" : "filter OFF"}`, tone: "ink" },
      { name: "RIGHT NOW", value: frames > 0 ? "1.0" : "0.0", hint: "outliers / s, last 5 s", tone: "ink" },
    ],
    heatmaps: heat,
    vmax: Math.max(1, ...heat.flatMap((m) => m.hits)),
    history: {
      x: Array.from({ length: 120 }, (_, i) => i - 119),
      high: Array.from({ length: 120 }, () => 0),
      lone: Array.from({ length: 120 }, (_, i) => (frames > 0 && i % 7 === 0 ? 1 : 0)),
    },
    excess: bins(60),
    excess_line: { x: f.spike_mm, label: `  SPIKE ${spike} mm${f.on ? "  →  removed" : ""}` },
    heights: bins(400),
    heights_range: [0, st.settings.belt_height],
    heights_line: { x: f.max_h_mm, label: `MAX HEIGHT ${maxH} mm  ` },
    subtitle:
      `counted on every frame, also while the filter is OFF${SEP}filter ${f.on ? "ON" : "OFF"}` +
      `${SEP}MAX HEIGHT ${maxH} mm${SEP}SPIKE ${spike} mm${SEP}CONFIRM ${f.confirm}` +
      (st.spikeNote ? `${SEP}${st.spikeNote}` : ""),
    note: st.spikeNote,
  };
}

export function dashboardData(st: MockState, asked: string): DashboardData {
  const s = st.settings;
  const unit = s.units;
  const tb = s.time_base;
  const len = (mm: number) => ulen(mm, unit);
  const [vname, vper] = UNITS[unit].vol;
  const kinds = {
    hour: { bucket: "minute", step: 60_000, count: 60, desc: "last 60 minutes" },
    day: { bucket: "hour", step: 3_600_000, count: 24, desc: "last 24 hours" },
    week: { bucket: "day", step: 86_400_000, count: 7, desc: "last 7 days" },
    month: { bucket: "day", step: 86_400_000, count: 31, desc: "last 31 days" },
  } as const;
  const range = asked in kinds ? (asked as keyof typeof kinds) : "day";
  const k = kinds[range];
  // Bucket starts on the local wall clock, published as Unix ms as the engine does.
  const zone = -new Date().getTimezoneOffset() * 60_000;
  const end = Math.floor((Date.now() + zone) / k.step) * k.step - zone;
  let cum = 0;
  const buckets = Array.from({ length: k.count }, (_, i) => {
    const vol = (k.step / 60_000) * (30 + 20 * Math.sin(i / 3)) * (i % 11 === 5 ? 0 : 1);
    cum += vol;
    return { start_ms: end - (k.count - 1 - i) * k.step, vol, cum };
  });
  /** A speed in mm/s per time base in the display unit. */
  const perTb = (mms: number) => (mms * TBASE[tb]) / UNITS[unit].f;
  const minutes = Array.from({ length: 600 }, (_, i) => (i - 599) / 60);
  const f = UNITS[unit].f;
  const lim = s.track_max / f;
  const measured = fmtSig(perTb(BOX_SPEED_MMS), 4);
  const set = speedText(s.speed, unit, tb);
  const differs = s.speed > 0 && Math.abs(BOX_SPEED_MMS - s.speed) > 0.15 * s.speed;
  const speedSub = `measured ${measured}${differs ? `${SEP}DIFFERS` : ""}`;
  const speedTone: Tone = differs ? "bad" : "muted";
  const offset = Number.isFinite(st.centreMm) ? st.centreMm - s.track_ref : null;
  const centre = trackHead(offset, s).text;
  return {
    range,
    bucket: k.bucket,
    step_ms: k.step,
    chart_title: `VOLUME PER ${k.bucket.toUpperCase()}  (${vname})`,
    chart_sub: `${k.desc}${SEP}bars: ${vname} per ${k.bucket}${SEP}line: cumulative ${vname}, right axis`,
    vname,
    buckets,
    tiles: [
      { name: "FLOW NOW", value: "41,300", unit: flowLabel(unit, tb), tone: "ink", sub: `at ${set} ${speedLabel(unit, tb)}`, sub_tone: "muted" },
      { name: "THIS HOUR", value: "512.4", unit: vname, tone: "ink", sub: "since 10:00", sub_tone: "muted" },
      { name: "TODAY", value: "4,120", unit: vname, tone: "ink", sub: "since midnight", sub_tone: "muted" },
      { name: "TOTAL", value: fmtCompact(st.totalMm3 / vper, 4), unit: vname, tone: "ink", sub: `${hms(st.liveS)} live`, sub_tone: "muted" },
      { name: "BELT SPEED", value: set || "—", unit: speedLabel(unit, tb), tone: "ink", sub: speedSub, sub_tone: speedTone },
      { name: "DIRECTION", value: "▲ FORWARD", unit: "", tone: "ink", sub: "along the belt (▲ arrow)", sub_tone: "muted" },
      { name: "LOAD CENTRE", value: offset === null ? "—" : `${offset >= 0 ? "+" : "−"}${len(Math.abs(offset))}`, unit, tone: "ink", sub: `swing ±${len(8)}${SEP}limit ${len(s.track_wobble)}`, sub_tone: "muted" },
    ],
    trends: {
      minutes,
      flow: minutes.map((m) => 41_000 + 2_000 * Math.sin(m)),
      offset: minutes.map((m) => (-20 + 8 * Math.sin((2 * Math.PI * m * 60) / 20)) / f),
      speed: minutes.map(() => perTb(BOX_SPEED_MMS)),
      vset: perTb(s.speed),
      lim,
    },
    gauge: {
      offset: offset === null ? null : offset / f,
      pp: offset === null ? 0 : 16 / f,
      lim,
      reach: Math.max(lim * 1.5, offset === null ? 0 : 1.25 * (Math.abs(offset) + 8) / f),
      state: offset === null ? "none" : "ok",
      marker_tone: "ok",
      band_tone: "accent",
      text: offset === null ? "no load on the belt" : `tracking OK${SEP}${centre}${SEP}swing ±${len(8)} ${unit}`,
      tone: offset === null ? "muted" : "ok",
    },
    status: {
      state: st.paused ? [`PAUSED${SEP}the total is not counting`, "warn"] : [`LIVE${SEP}counting`, "ok"],
      rows: [
        ["BELT SPEED", `MANUAL${SEP}${set} ${speedLabel(unit, tb)}${SEP}measured ${measured}`],
        ["DIRECTION", `▲ FORWARD${SEP}along the belt (▲ arrow)`],
        ["DENSITY", `not set${SEP}no mass figures`],
        ["LOAD CENTRE", `${centre}${SEP}swing ±${len(8)} ${unit}`],
        ["LIMITS", `wander ${len(s.track_max)}${SEP}wobble ${len(s.track_wobble)} ${unit}`],
        ["TOTAL", `since ${hhmm(st.sinceMs)}${SEP}${hms(st.liveS)} live`],
        ["LOG", `1,440 minutes${SEP}mining_sentry.db`],
      ],
    },
    subtitle:
      `${k.desc}${SEP}trends: last 10 minutes${SEP}UNITS ${unit}${SEP}${tb === "min" ? "PER MIN" : "PER HOUR"}` +
      (st.dashNote ? `${SEP}${st.dashNote}` : ""),
    note: st.dashNote,
  };
}

/** An export period's label as the engine words it: the reset time, the days logged, else what it covers. */
function exportLabel(st: MockState, period: ExportData["period"]): string {
  const labels: Record<ExportData["period"], string> = {
    reset: `since reset ${hhmm(st.sinceMs)}`,
    hour: "the last 60 minutes",
    today: "since midnight",
    "24h": "the last 24 hours",
    all: "all logged (1 day)",
  };
  return labels[period];
}

export function exportData(st: MockState, asked: string): ExportData {
  const s = st.settings;
  const [vname, vper] = UNITS[s.units].vol;
  const titles = {
    reset: "SINCE RESET",
    hour: "LAST HOUR",
    today: "TODAY",
    "24h": "LAST 24 H",
    all: "ALL LOGGED",
  } as const;
  const period = asked in titles ? (asked as keyof typeof titles) : "reset";
  const title = titles[period];
  return {
    period,
    title,
    label: exportLabel(st, period),
    line1: `${title}${SEP}${new Date(st.sinceMs).toISOString().substring(0, 16).replace("T", " ")}  →  ${hhmm(localMs())}${SEP}1 minutes with data`,
    line2: `${fmtSig(st.totalMm3 / vper, 4)} ${vname}${SEP}no density${SEP}${hms(st.liveS)} live${SEP}mean flow 41,300 ${flowLabel(s.units, s.time_base)}${SEP}tracking OK`,
    running: true,
    recording: st.recording ? `●  tof_rec${SEP}0 frames${SEP}0:00:00${SEP}0.0 MB` : "off",
    recording_on: st.recording,
    export_dir: "C:\\MiningSentry\\exports",
  };
}
