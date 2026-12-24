// The belt: its geometry, the speed and the density, the tracking limits and the centre, and the
// daily reset of the counted total.

import { useEffect, useId, useRef, useState } from "react";
import type { Settings } from "../../backend/types";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { FIELD_CLASS, NumberField, parseNumber } from "../../components/NumberField";
import { Toggle } from "../../components/Toggle";
import { Waiting } from "../../components/Waiting";
import { fmtIn, fromDisplayLength, UNITS, type Unit } from "../../lib/units";
import { usePending } from "../../lib/usePending";
import { sendSettings } from "../../panels/sendSettings";
import { runAndTell } from "../../shell/actions";
import { useApp } from "../../state/store";
import { SpeedControls } from "../live/SpeedControls";
import { flash, save } from "./save";

/** The two geometry keys, their names in a message and their bounds (mm). */
const GEOMETRY = {
  belt_height: { name: "belt height", min: 50, max: 10000 },
  spacing: { name: "spacing", min: 0, max: 10000 },
} as const;
type GeometryKey = keyof typeof GEOMETRY;

/** Bounds of the wander and the wobble limit (mm). */
const TRACK_MIN_MM = 1;
const TRACK_MAX_MM = 5000;

/** The time of the daily reset until one is chosen. */
const RESET_TIME = "06:00";

/** A geometry value typed in the display unit, in mm as the viewer rounds it; NaN when it is not a number. */
function typedMm(v: number | null, unit: Unit): number {
  return v === null || Number.isNaN(v) ? Number.NaN : Math.round(v * UNITS[unit].f * 1000) / 1000;
}

function inRange(key: GeometryKey, mm: number): boolean {
  return mm >= GEOMETRY[key].min && mm <= GEOMETRY[key].max;
}

/** The belt height and the sensor spacing, each on ENTER or both with Apply. */
function Geometry({ settings }: { settings: Settings }) {
  const { units: u, belt_height: height, spacing } = settings;
  /** The changes on their way, from a field or from Apply: Apply waits for them. */
  const [writes, setWrites] = useState(0);
  /** The change on its way by key: ENTER and then leaving the field sends it once. */
  const sending = useRef<Partial<Record<GeometryKey, { mm: number; done: Promise<void> }>>>({});
  /** The text typed and not yet applied, by key. */
  const drafts = useRef<Partial<Record<GeometryKey, string>>>({});
  /** Changed to show the stored geometry again in both fields. */
  const [fieldsKey, setFieldsKey] = useState(0);
  /** Apply's id: leaving a field for Apply leaves its text to Apply. */
  const applyId = useId();

  // A field shows the stored value again when it changes (or the unit does): its draft goes.
  useEffect(() => {
    delete drafts.current.belt_height;
  }, [u, height]);
  useEffect(() => {
    delete drafts.current.spacing;
  }, [u, spacing]);

  async function send(patch: Partial<Record<GeometryKey, number>>) {
    setWrites((n) => n + 1);
    try {
      await save(patch);
    } finally {
      setWrites((n) => n - 1);
    }
  }

  function refuse(key: GeometryKey) {
    delete drafts.current[key];
    const g = GEOMETRY[key];
    flash(`${g.name}: ${fmtIn(g.min, u)} .. ${fmtIn(g.max, u)} ${u}`);
  }

  /** ENTER in a field, or leaving it for anything but Apply: that key alone. */
  function commit(key: GeometryKey, v: number | null) {
    delete drafts.current[key];
    const mm = typedMm(v, u);
    if (!inRange(key, mm)) return false;
    const last = sending.current[key];
    if (last?.mm === mm) return last.done;
    if (mm === settings[key] && !last) return;
    const change = { mm, done: send({ [key]: mm }) };
    sending.current[key] = change;
    return change.done.finally(() => {
      if (sending.current[key] === change) delete sending.current[key];
    });
  }

  /** The value typed for `key` and not yet applied; nothing when there is none or it is refused. */
  function typed(key: GeometryKey): Partial<Record<GeometryKey, number>> {
    const text = drafts.current[key];
    if (text === undefined || text.trim() === fmtIn(settings[key], u)) return {};
    const mm = typedMm(parseNumber(text), u);
    if (inRange(key, mm)) return mm === settings[key] ? {} : { [key]: mm };
    refuse(key);
    return {};
  }

  /** Apply: what was typed, in one change. A stored value is never sent, as it may be on its way out. */
  async function apply() {
    const patch = { ...typed("belt_height"), ...typed("spacing") };
    if (Object.keys(patch).length > 0) await send(patch);
    drafts.current = {};
    setFieldsKey((k) => k + 1);
  }

  function field(key: GeometryKey, label: string) {
    return (
      <NumberField
        key={`${key}-${fieldsKey}`}
        label={`${label} (${u})`}
        value={settings[key]}
        format={(mm) => fmtIn(mm, u)}
        commitOnBlur={(e) => (e.relatedTarget as HTMLElement | null)?.id !== applyId}
        onText={(text) => {
          drafts.current[key] = text;
        }}
        onCommit={(v) => commit(key, v)}
        onRefuse={() => refuse(key)}
        className="w-32"
      />
    );
  }

  return (
    <div className="flex flex-wrap items-end gap-2">
      {field("belt_height", "Belt height")}
      {field("spacing", "Spacing")}
      <Button id={applyId} variant="primary" disabled={writes > 0} onClick={() => void apply()}>
        Apply
      </Button>
    </div>
  );
}

/** How far the load may lie off the centre and swing, and the centre itself. */
function Tracking({ settings }: { settings: Settings }) {
  const [pending, run] = usePending<"centre">();
  const u = settings.units;

  function commit(key: "track_max" | "track_wobble", v: number | null) {
    if (v === null) return false;
    const mm = Math.round(fromDisplayLength(v, u) * 1000) / 1000;
    if (!(mm >= TRACK_MIN_MM && mm <= TRACK_MAX_MM) || mm === settings[key]) return false;
    return sendSettings({ [key]: mm });
  }

  return (
    <div className="flex flex-wrap items-end gap-2">
      <NumberField
        label={`Wander limit (${u})`}
        value={settings.track_max}
        format={(mm) => fmtIn(mm, u)}
        onCommit={(v) => commit("track_max", v)}
        className="w-32"
      />
      <NumberField
        label={`Wobble limit (${u})`}
        value={settings.track_wobble}
        format={(mm) => fmtIn(mm, u)}
        onCommit={(v) => commit("track_wobble", v)}
        className="w-32"
      />
      {/* The reply may also be that nothing lies on the belt: it takes no tone. */}
      <Button disabled={pending.has("centre")} onClick={() => void run("centre", () => runAndTell("set_centre", "ink"))}>
        Set centre
      </Button>
    </div>
  );
}

/** Whether the counted total starts again every day, and when. */
function DailyReset({ stored }: { stored: string | null }) {
  const [time, setTime] = useState(stored ?? RESET_TIME);
  const [pending, run] = usePending<"toggle">();
  useEffect(() => {
    if (stored !== null) setTime(stored);
  }, [stored]);

  /**
   * Sends the typed time on ENTER or on leaving the field. The field reports a time after every
   * digit, and one passed on the way to the time meant could reset the total there and then.
   */
  async function commit() {
    if (stored === null || time === stored) return;
    if (time !== "") await save({ daily_reset: time });
    setTime(useApp.getState().settings?.daily_reset ?? stored);
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <Toggle
          label="Daily total reset"
          on={stored !== null}
          disabled={pending.has("toggle")}
          onChange={(on) => void run("toggle", () => save({ daily_reset: on ? time || RESET_TIME : null }))}
        />
        <input
          type="time"
          step={60}
          aria-label="Daily total reset time"
          value={time}
          disabled={stored === null}
          onChange={(e) => setTime(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === "Enter") void commit();
            if (e.key === "Escape" && stored !== null) setTime(stored);
          }}
          className={`${FIELD_CLASS} w-32`}
        />
      </div>
      <p className="text-xs text-muted">The counted total starts again at this time every day.</p>
    </div>
  );
}

export function BeltCard() {
  const settings = useApp((s) => s.settings);
  return (
    <Card id="belt" title="Belt" bodyClassName="gap-4!">
      {settings ? (
        <>
          <Geometry settings={settings} />
          {/* The controls bring a margin of their own. */}
          <div className="-m-1">
            <SpeedControls />
          </div>
          <Tracking settings={settings} />
          <DailyReset stored={settings.daily_reset} />
        </>
      ) : (
        <Waiting />
      )}
    </Card>
  );
}
