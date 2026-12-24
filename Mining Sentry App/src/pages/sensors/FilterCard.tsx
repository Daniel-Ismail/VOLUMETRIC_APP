// The outlier filter: its switch, its three sliders, how removed zones are filled, the outlier
// counter and the warning about blocked zones, with the way to the spike monitor.

import { TriangleAlert } from "lucide-react";
import { useState } from "react";
import { backend } from "../../backend";
import type { Settings, Snapshot } from "../../backend/types";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { NumberField } from "../../components/NumberField";
import { Slider } from "../../components/Slider";
import { Toggle } from "../../components/Toggle";
import { TONE_TEXT } from "../../components/tone";
import { Waiting } from "../../components/Waiting";
import { ulen, type Unit } from "../../lib/units";
import { usePending } from "../../lib/usePending";
import { sendSettings } from "../../panels/sendSettings";
import { ERROR_MS, resetSpikeCounters } from "../../shell/actions";
import { useApp } from "../../state/store";

/** Fill square: zones each side of a removed zone. */
const FILL_AROUND_MIN = 1;
const FILL_AROUND_MAX = 7;
const FILL_FLASH = `fill square: ${FILL_AROUND_MIN} .. ${FILL_AROUND_MAX} zones each side`;
/** How long the fill square message stays (ms), as the viewer's footer. */
const FLASH_MS = 5000;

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

/** Changes the filter; the snapshots show it, only a failure is toasted. */
function setFilter(args: Record<string, unknown>): Promise<void> {
  return backend()
    .invoke("filter_set", args)
    .then(() => {})
    .catch((err: unknown) => {
      useApp.getState().pushToast(String(err), "bad", ERROR_MS);
    });
}

function FilterSwitch({ on }: { on: boolean }) {
  const [pending, run] = usePending<"on">();
  return (
    <Toggle
      label="FILTER"
      on={on}
      disabled={pending.has("on")}
      onChange={(v) => void run("on", () => setFilter({ on: v }))}
    />
  );
}

export function FilterCard({ className = "" }: { className?: string }) {
  const snap = useApp((s) => s.snapshot);
  return (
    <Card
      id="filter"
      page="sensors"
      title="Outlier filter"
      className={`py-2 ${className}`}
      bodyClassName="overflow-auto gap-1!"
      actions={snap && <FilterSwitch on={snap.filter.on} />}
    >
      {snap ? <FilterControls snap={snap} /> : <Waiting />}
    </Card>
  );
}

function FilterControls({ snap }: { snap: Snapshot }) {
  const settings = useApp((s) => s.settings);
  /** The slider being moved and where it is: the filter changes when it is let go. */
  const [drag, setDrag] = useState<{ key: SliderKey; value: number } | null>(null);
  /** While a FILL change is on its way there is no next click: it cycles from the record that comes back. */
  const [pending, run] = usePending<"fill" | "reset">();

  const f = snap.filter;
  const fill = settings?.fill_mode ?? f.fill;
  const published: Record<SliderKey, number> = { max_h: f.max_h_mm, spike: f.spike_mm, confirm: f.confirm };
  const off = !f.on;
  const unit = (settings?.units ?? snap.unit) as Unit;

  async function release(key: SliderKey, value: number) {
    if (value !== published[key]) await setFilter({ [SLIDERS[key].arg]: value });
    setDrag(null);
  }

  function commitFillAround(v: number | null, waiting: boolean) {
    const n = v === null ? Number.NaN : Math.trunc(v);
    if (!(n >= FILL_AROUND_MIN && n <= FILL_AROUND_MAX)) return false;
    if (n === settings?.fill_around && !waiting) return;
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
        className="w-full"
      />
    );
  }

  return (
    <>
      <div className="grid grid-cols-2 items-end gap-x-4 gap-y-1">
        {slider("max_h", Math.max(SLIDERS.max_h.min, snap.h_mm))}
        {slider("spike", SLIDERS.spike.max)}
        {slider("confirm", SLIDERS.confirm.max)}
        {settings && (
          <div className="flex flex-col gap-1">
            <span className="whitespace-pre text-xs font-semibold tracking-wide text-muted">
              {f.labels.fill}
            </span>
            <div className="flex items-center gap-1">
              <Button
                className="w-16"
                disabled={pending.has("fill")}
                onClick={() => void run("fill", () => sendSettings({ fill_mode: NEXT_FILL[fill] }))}
              >
                {fill.toUpperCase()}
              </Button>
              <NumberField
                aria-label="fill square"
                value={settings.fill_around}
                onCommit={commitFillAround}
                onRefuse={() => useApp.getState().pushToast(FILL_FLASH, "warn", FLASH_MS)}
                className="w-12"
              />
            </div>
          </div>
        )}
        <Button variant="quiet" className="text-accent!" onClick={() => useApp.getState().setPage("alerts")}>
          SPIKE MONITOR
        </Button>
        <Button disabled={pending.has("reset")} onClick={() => void run("reset", resetSpikeCounters)}>RESET COUNTERS</Button>
      </div>
      <p className={`num whitespace-pre-wrap text-xs ${TONE_TEXT[f.counter[1]]}`}>{f.counter[0]}</p>
      {snap.warnings.blocked && (
        <p
          role="status"
          className="mt-auto flex items-start gap-2 rounded-md bg-warn-face px-3 py-2 text-sm font-semibold whitespace-pre-wrap text-warn"
        >
          <TriangleAlert size={16} strokeWidth={1.7} aria-hidden="true" className="mt-0.5 shrink-0" />
          {snap.warnings.blocked}
        </p>
      )}
    </>
  );
}
