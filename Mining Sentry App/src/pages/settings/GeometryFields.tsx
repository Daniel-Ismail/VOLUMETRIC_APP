// The belt's geometry: its height under the sensors and the sensor spacing.

import { useEffect, useId, useRef, useState } from "react";
import type { Settings } from "../../backend/types";
import { Button } from "../../components/Button";
import { NumberField, parseNumber } from "../../components/NumberField";
import { flash, save } from "../../lib/save";
import { fmtIn, UNITS, type Unit } from "../../lib/units";

/** The two geometry keys, their names in a message and their bounds (mm). */
const GEOMETRY = {
  belt_height: { name: "belt height", min: 50, max: 10000 },
  spacing: { name: "spacing", min: 0, max: 10000 },
} as const;
type GeometryKey = keyof typeof GEOMETRY;

/** A geometry value typed in the display unit, in mm as the viewer rounds it; NaN when it is not a number. */
function typedMm(v: number | null, unit: Unit): number {
  return v === null || Number.isNaN(v) ? Number.NaN : Math.round(v * UNITS[unit].f * 1000) / 1000;
}

function inRange(key: GeometryKey, mm: number): boolean {
  return mm >= GEOMETRY[key].min && mm <= GEOMETRY[key].max;
}

/** The belt height and the sensor spacing, each on ENTER or both with Apply. */
export function GeometryFields({ settings }: { settings: Settings }) {
  const u = settings.units;
  /** The changes on their way, from a field or from Apply: Apply waits for them. */
  const [writes, setWrites] = useState(0);
  /** The change on its way by key: ENTER and then leaving the field sends it once. */
  const sending = useRef<Partial<Record<GeometryKey, { mm: number; done: Promise<void> }>>>({});
  /** The text typed and not yet applied, by key. */
  const drafts = useRef<Partial<Record<GeometryKey, string>>>({});
  /** Counts how often a field was set back to the stored value, by key. */
  const [resets, setResets] = useState<Record<GeometryKey, number>>({ belt_height: 0, spacing: 0 });
  /** Apply's id: leaving a field for Apply leaves its text to Apply. */
  const applyId = useId();

  // What was typed in another unit is worth nothing any more; the fields drop it too.
  useEffect(() => {
    drafts.current = {};
  }, [u]);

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
  function commit(key: GeometryKey, v: number | null, waiting: boolean) {
    delete drafts.current[key];
    const mm = typedMm(v, u);
    if (!inRange(key, mm)) return false;
    const last = sending.current[key];
    if (last?.mm === mm) return last.done;
    if (mm === settings[key] && !waiting) return;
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
    drafts.current = {};
    if (Object.keys(patch).length > 0) await send(patch);
    // A field that is typed in again, or has sent another value since, keeps its text.
    const settled = (key: GeometryKey) => (drafts.current[key] === undefined && !sending.current[key] ? 1 : 0);
    const [height, spacing] = [settled("belt_height"), settled("spacing")];
    setResets((was) => ({ belt_height: was.belt_height + height, spacing: was.spacing + spacing }));
  }

  function field(key: GeometryKey, label: string) {
    return (
      <NumberField
        label={`${label} (${u})`}
        value={settings[key]}
        format={(mm) => fmtIn(mm, u)}
        revision={`${u} ${resets[key]}`}
        commitOnBlur={(e) => (e.relatedTarget as HTMLElement | null)?.id !== applyId}
        waiting={writes > 0}
        onText={(text) => {
          // Escape leaves nothing typed. The stored text typed again is no change either, except
          // while a change is on its way: the stored value is then not yet the one to compare with.
          if (text === null || (writes === 0 && text === fmtIn(settings[key], u))) delete drafts.current[key];
          else drafts.current[key] = text;
        }}
        onCommit={(v, waiting) => commit(key, v, waiting)}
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
