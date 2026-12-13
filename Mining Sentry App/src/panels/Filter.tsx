// OUTLIER FILTER: the filter switch, its three sliders, how removed zones are filled, and the
// outlier counter, with the way to the spike monitor.

import { useState } from "react";
import { backend } from "../backend";
import type { Settings } from "../backend/types";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { NumberField } from "../components/NumberField";
import { Slider } from "../components/Slider";
import { Toggle } from "../components/Toggle";
import { TONE_TEXT } from "../components/tone";
import { ulen, type Unit } from "../lib/units";
import { openPanel } from "../shell/panels";
import { useApp } from "../state/store";
import { sendSettings } from "./sendSettings";

/** Fill square: zones each side of a removed zone. */
const FILL_AROUND_MIN = 1;
const FILL_AROUND_MAX = 7;
const FILL_FLASH = `fill square: ${FILL_AROUND_MIN} .. ${FILL_AROUND_MAX} zones each side`;
/** How long the fill square message stays (ms), as the viewer's footer. */
const FLASH_MS = 5000;
const ERROR_MS = 6000;
/** What RESET COUNTERS says when done, as the viewer's note. */
const RESET_TEXT = "counters reset";

type FillMode = Settings["fill_mode"];
const NEXT_FILL: Record<FillMode, FillMode> = { hold: "avg", avg: "zero", zero: "hold" };

/** The sliders: the filter_set argument each one sets, its range (the top of MAX HEIGHT is the belt height) and step. */
const SLIDERS = {
  max_h: { arg: "maxHMm", min: 50, step: 10 },
  spike: { arg: "spikeMm", min: 20, max: 400, step: 10 },
  confirm: { arg: "confirm", min: 1, max: 10, step: 1 },
} as const;
type SliderKey = keyof typeof SLIDERS;

/** A slider's label for `value` while it is moved, worded as the engine publishes it. */
function dragLabel(key: SliderKey, value: number, unit: Unit): string {
  if (key === "max_h") return `MAX HEIGHT  ${ulen(value, unit)} ${unit}`;
  if (key === "spike") return `SPIKE  > ${ulen(value, unit)} ${unit}`;
  return value > 1 ? `CONFIRM  ${value}` : "CONFIRM  off";
}

export function Filter() {
  const snap = useApp((s) => s.snapshot);
  const settings = useApp((s) => s.settings);
  /** The slider being moved and where it is: the filter changes when it is let go. */
  const [drag, setDrag] = useState<{ key: SliderKey; value: number } | null>(null);
  /** A filter command is on its way: its controls take no second click until it is answered. */
  const [busy, setBusy] = useState(false);
  /** A FILL change is on its way: the next click cycles from the record that comes back. */
  const [fillBusy, setFillBusy] = useState(false);
  if (!snap) {
    return (
      <div className="flex h-full items-center justify-center text-xs font-semibold tracking-wide text-muted">
        WAITING FOR DATA
      </div>
    );
  }

  const f = snap.filter;
  const fill = settings?.fill_mode ?? f.fill;
  const published: Record<SliderKey, number> = { max_h: f.max_h_mm, spike: f.spike_mm, confirm: f.confirm };
  const off = !f.on;
  const unit = (settings?.units ?? snap.unit) as Unit;

  async function cycleFill() {
    setFillBusy(true);
    try {
      await sendSettings({ fill_mode: NEXT_FILL[fill] });
    } finally {
      setFillBusy(false);
    }
  }

  async function command(cmd: string, args?: Record<string, unknown>) {
    setBusy(true);
    try {
      await (args === undefined ? backend().invoke(cmd) : backend().invoke(cmd, args));
      // The engine shows its note only in the spike monitor's subtitle; here the toast says it.
      if (cmd === "spike_reset") useApp.getState().pushToast(RESET_TEXT, "ok", FLASH_MS);
    } catch (err) {
      useApp.getState().pushToast(String(err), "bad", ERROR_MS);
    } finally {
      setBusy(false);
    }
  }

  async function release(key: SliderKey, value: number) {
    if (value !== published[key]) await command("filter_set", { [SLIDERS[key].arg]: value });
    setDrag(null);
  }

  function commitFillAround(v: number | null) {
    const n = v === null ? Number.NaN : Math.trunc(v);
    if (!(n >= FILL_AROUND_MIN && n <= FILL_AROUND_MAX)) return false;
    if (n === settings?.fill_around) return;
    return sendSettings({ fill_around: n });
  }

  function slider(key: SliderKey, max: number) {
    const s = SLIDERS[key];
    const moving = drag?.key === key ? drag.value : null;
    return (
      <Slider
        label={moving === null ? f.labels[key] : dragLabel(key, moving, unit)}
        value={moving ?? published[key]}
        min={s.min}
        max={max}
        step={s.step}
        muted={off}
        onChange={(value) => setDrag({ key, value })}
        onRelease={(value) => void release(key, value)}
        className="w-36"
      />
    );
  }

  return (
    <div className="flex min-h-full flex-col gap-2 p-2">
      <Card title="OUTLIER FILTER">
        <div className="flex flex-wrap items-end gap-2">
          <Toggle
            label="FILTER"
            on={f.on}
            disabled={busy}
            onChange={(on) => void command("filter_set", { on })}
          />
          {slider("max_h", Math.max(SLIDERS.max_h.min, snap.h_mm))}
          {slider("spike", SLIDERS.spike.max)}
          {slider("confirm", SLIDERS.confirm.max)}
        </div>
        {settings && (
          <div className="flex flex-col gap-1">
            <span className={`whitespace-pre text-xs font-semibold tracking-wide ${off ? "text-muted/60" : "text-muted"}`}>
              {f.labels.fill}
            </span>
            <div className="flex items-center gap-1">
              <Button className="w-16" disabled={fillBusy} onClick={() => void cycleFill()}>
                {fill.toUpperCase()}
              </Button>
              <NumberField
                aria-label="fill square"
                value={settings.fill_around}
                onCommit={commitFillAround}
                onRefuse={() => useApp.getState().pushToast(FILL_FLASH, "warn", FLASH_MS)}
                className={`w-12 ${off || fill === "zero" ? "opacity-50" : ""}`}
              />
            </div>
          </div>
        )}
        <p className={`num whitespace-pre-wrap text-xs ${TONE_TEXT[f.counter[1]]}`}>{f.counter[0]}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="quiet" onClick={() => openPanel("spike")}>
            <span className="text-accent">SPIKE MONITOR</span>
          </Button>
          <Button disabled={busy} onClick={() => void command("spike_reset")}>RESET COUNTERS</Button>
        </div>
      </Card>
    </div>
  );
}
