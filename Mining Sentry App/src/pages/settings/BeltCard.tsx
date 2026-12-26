// The belt: its geometry, the speed and the density, the tracking limits and the centre, and the
// daily reset of the counted total.

import { useEffect, useState } from "react";
import type { Settings } from "../../backend/types";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { FIELD_CLASS, NumberField } from "../../components/NumberField";
import { Toggle } from "../../components/Toggle";
import { Waiting } from "../../components/Waiting";
import { fmtIn, fromDisplayLength } from "../../lib/units";
import { usePending } from "../../lib/usePending";
import { runAndTell } from "../../shell/actions";
import { useApp } from "../../state/store";
import { SpeedControls } from "../live/SpeedControls";
import { save } from "../../lib/save";
import { GeometryFields } from "./GeometryFields";

/** Bounds of the wander and the wobble limit (mm). */
const TRACK_MIN_MM = 1;
const TRACK_MAX_MM = 5000;

/** The time of the daily reset until one is chosen. */
const RESET_TIME = "06:00";

/** How far the load may lie off the centre and swing, and the centre itself. */
function Tracking({ settings }: { settings: Settings }) {
  const [pending, run] = usePending<"centre">();
  const u = settings.units;

  function commit(key: "track_max" | "track_wobble", v: number | null, waiting: boolean) {
    if (v === null) return false;
    const mm = Math.round(fromDisplayLength(v, u) * 1000) / 1000;
    if (!(mm >= TRACK_MIN_MM && mm <= TRACK_MAX_MM) || (mm === settings[key] && !waiting)) return false;
    return save({ [key]: mm });
  }

  return (
    <div className="flex flex-wrap items-end gap-2">
      <NumberField
        label={`Wander limit (${u})`}
        value={settings.track_max}
        format={(mm) => fmtIn(mm, u)}
        onCommit={(v, waiting) => commit("track_max", v, waiting)}
        className="w-32"
      />
      <NumberField
        label={`Wobble limit (${u})`}
        value={settings.track_wobble}
        format={(mm) => fmtIn(mm, u)}
        onCommit={(v, waiting) => commit("track_wobble", v, waiting)}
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
   * Sends the typed time on ENTER or on leaving the field and its switch: the field reports a time
   * after every digit, and the switch sends what it needs of the time itself.
   */
  async function commit() {
    if (stored === null || time === stored || pending.has("toggle")) return;
    if (time !== "") await save({ daily_reset: time });
    setTime(useApp.getState().settings?.daily_reset ?? stored);
  }

  return (
    <div className="flex flex-col gap-1">
      <div
        className="flex items-center gap-2"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) void commit();
        }}
      >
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
          onKeyDown={(e) => {
            if (e.key === "Enter") void commit();
            if (e.key === "Escape" && stored !== null) setTime(stored);
          }}
          className={`${FIELD_CLASS} w-32`}
        />
      </div>
      <p className="text-xs text-muted">The counted total starts again at this time every day, from the next time on.</p>
    </div>
  );
}

export function BeltCard() {
  const settings = useApp((s) => s.settings);
  return (
    <Card id="belt" title="Belt" bodyClassName="gap-4!">
      {settings ? (
        <>
          <GeometryFields settings={settings} />
          {/* The controls bring a margin of their own. */}
          <div className="-m-1">
            <SpeedControls captions="sentence" />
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
