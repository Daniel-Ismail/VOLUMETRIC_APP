// BELT: the belt speed and where it comes from, the material density, the total, and the
// sideways tracking of the load, with the engine's five belt figures.

import { useRef } from "react";
import { backend } from "../backend";
import type { Settings, Tone } from "../backend/types";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { NumberField } from "../components/NumberField";
import { Tile } from "../components/Tile";
import { fmtPlain } from "../lib/format";
import { fmtIn, fromDisplayLength, fromDisplaySpeed, speedText, UNITS } from "../lib/units";
import { usePending } from "../lib/usePending";
import { useSize } from "../lib/useSize";
import { openPanel } from "../shell/panels";
import { useApp } from "../state/store";
import { sendSettings } from "./sendSettings";
import { warningOf } from "./sensors";

const SUBTITLE =
  "belt speed gives the flow and the total  ·  direction, measured speed and sideways tracking of the load";
/** Fastest belt speed accepted (mm/s). */
const SPEED_MAX_MMS = 50000;
/** Densest material accepted (kg/m³). */
const DENSITY_MAX_KGM3 = 30000;
/** Bounds of MAX WANDER and WOBBLE (mm). */
const TRACK_MIN_MM = 1;
const TRACK_MAX_MM = 5000;
/** How long a message about this panel's controls stays (ms), as the viewer's footer. */
const FLASH_MS = 5000;
/** From this panel width (px) SPEED AND FLOW and TRACKING stand side by side. */
const TWO_COLUMNS_PX = 1000;
const ERROR_MS = 6000;

type SpeedMode = Settings["speed_mode"];
const MODE_NAMES: Record<SpeedMode, string> = { manual: "MANUAL", board: "BOARD", sensors: "SENSORS" };
const NEXT_MODE: Record<SpeedMode, SpeedMode> = { manual: "board", board: "sensors", sensors: "manual" };

function toast(text: string, tone: Tone, ms: number) {
  useApp.getState().pushToast(text, tone, ms);
}

/** Runs a command whose message the engine shows in the footer itself. */
function command(name: string): Promise<void> {
  return backend()
    .invoke(name)
    .then(() => {})
    .catch((err: unknown) => toast(String(err), "bad", ERROR_MS));
}

/** The buttons that send something, each disabled until its answer is in. */
type Action = "speed_mode" | "time_base" | "reset_total" | "set_centre";

/**
 * The speed box outside MANUAL: it shows the reading of the speed source and takes no typing;
 * ENTER says so.
 */
function SpeedReading({ label, text, mode }: { label: string; text: string; mode: SpeedMode }) {
  const flash =
    `${MODE_NAMES[mode]}: the box shows the ${mode === "board" ? "board" : "measured"} speed  ·  ` +
    "switch to MANUAL to type one";
  return (
    <label className="inline-flex w-28 flex-col gap-1">
      <span className="whitespace-pre text-xs font-semibold tracking-wide text-muted">{label}</span>
      <input
        type="text"
        readOnly
        value={text}
        onKeyDown={(e) => {
          if (e.key === "Enter") toast(flash, "muted", FLASH_MS);
        }}
        className="num min-h-8 w-full min-w-0 rounded-sm border border-line bg-panel px-2 text-sm text-muted outline-none focus:border-accent"
      />
    </label>
  );
}

export function Belt() {
  const settings = useApp((s) => s.settings);
  const snap = useApp((s) => s.snapshot);
  const root = useRef<HTMLDivElement>(null);
  const { w } = useSize(root);
  const [pending, run] = usePending<Action>();
  if (!settings) {
    return (
      <div ref={root} className="flex h-full items-center justify-center text-xs font-semibold tracking-wide text-muted">
        WAITING FOR DATA
      </div>
    );
  }

  const u = settings.units;
  const tb = settings.time_base;
  const spec = UNITS[u];
  const mode = settings.speed_mode;
  const speedLabel = `BELT SPEED  (${u}/${tb})`;
  const active = snap?.warnings.active ?? [];
  const wide = w >= TWO_COLUMNS_PX;

  function commitSpeed(v: number | null) {
    const mms = v === null ? 0 : fromDisplaySpeed(v, u, tb);
    if (!(Number.isFinite(mms) && mms >= 0 && mms <= SPEED_MAX_MMS) || mms === settings!.speed) {
      return false;
    }
    return sendSettings({ speed: mms });
  }

  function commitDensity(v: number | null) {
    const kgm3 = v === null ? null : v * spec.dens[1];
    if (kgm3 !== null && !(Number.isFinite(kgm3) && kgm3 > 0 && kgm3 <= DENSITY_MAX_KGM3)) return false;
    if (kgm3 === settings!.density) return false;
    return sendSettings({ density: kgm3 });
  }

  function commitTrack(key: "track_max" | "track_wobble", v: number | null) {
    if (v === null) return false;
    const mm = Math.round(fromDisplayLength(v, u) * 1000) / 1000;
    if (!(mm >= TRACK_MIN_MM && mm <= TRACK_MAX_MM) || mm === settings![key]) return false;
    return sendSettings({ [key]: mm });
  }

  return (
    <div ref={root} className="flex min-h-full flex-col gap-2 p-2">
      <p className="whitespace-pre-wrap text-xs text-muted">{SUBTITLE}</p>

      <div
        data-columns={wide ? "2" : "1"}
        className={`grid items-start gap-2 ${wide ? "grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" : "grid-cols-1"}`}
      >
        <Card title="SPEED AND FLOW" warning={warningOf(active, ["no-speed", "differs"])}>
          <div className="flex flex-wrap items-end gap-2">
            {mode === "manual" ? (
              <NumberField
                label={speedLabel}
                value={settings.speed > 0 ? settings.speed : null}
                format={(mms) => speedText(mms, u, tb)}
                allowEmpty
                onCommit={commitSpeed}
                className="w-28"
              />
            ) : (
              <SpeedReading label={speedLabel} text={speedText(snap?.speed.used_mms ?? 0, u, tb)} mode={mode} />
            )}
            <Button
              disabled={pending.has("speed_mode")}
              onClick={() => void run("speed_mode", () => sendSettings({ speed_mode: NEXT_MODE[mode] }))}
            >
              {MODE_NAMES[mode]}
            </Button>
            <Button
              disabled={pending.has("time_base")}
              onClick={() => void run("time_base", () => sendSettings({ time_base: tb === "min" ? "h" : "min" }))}
            >
              {tb === "min" ? "PER MIN" : "PER HOUR"}
            </Button>
            <NumberField
              label={`DENSITY  (${spec.dens[0]})`}
              value={settings.density}
              format={(kgm3) => fmtPlain(kgm3 / spec.dens[1])}
              allowEmpty
              onCommit={commitDensity}
              className="w-28"
            />
            <Button
              disabled={pending.has("reset_total")}
              onClick={() => void run("reset_total", () => command("reset_total"))}
            >
              RESET TOTAL
            </Button>
          </div>
          {snap && (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2">
              <Tile {...snap.belt.flow} />
              <Tile {...snap.belt.total} />
              <Tile {...snap.belt.direction} />
              <Tile {...snap.belt.speed} />
            </div>
          )}
        </Card>

        <Card title="TRACKING" warning={warningOf(active, ["wander", "wobble"])}>
          <div className="flex flex-wrap items-end gap-2">
            <NumberField
              label={`MAX WANDER  (${u})`}
              value={settings.track_max}
              format={(mm) => fmtIn(mm, u)}
              onCommit={(v) => commitTrack("track_max", v)}
              className="w-28"
            />
            <NumberField
              label={`WOBBLE  (${u})`}
              value={settings.track_wobble}
              format={(mm) => fmtIn(mm, u)}
              onCommit={(v) => commitTrack("track_wobble", v)}
              className="w-28"
            />
            <Button
              disabled={pending.has("set_centre")}
              onClick={() => void run("set_centre", () => command("set_centre"))}
            >
              SET CENTRE
            </Button>
          </div>
          {snap && (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2">
              <Tile {...snap.belt.centre} />
            </div>
          )}
        </Card>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => openPanel("dashboard")}>DASHBOARD</Button>
        <Button variant="primary" onClick={() => openPanel("export")}>EXPORT</Button>
      </div>
    </div>
  );
}
