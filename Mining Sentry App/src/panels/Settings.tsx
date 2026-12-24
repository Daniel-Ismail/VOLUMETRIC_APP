// SETTINGS: the belt geometry, how figures are shown, where the data is kept and for how long,
// what this build is, and the way back to the default layout.

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { backend } from "../backend";
import type { Settings as SettingsRecord } from "../backend/types";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { NumberField, parseNumber } from "../components/NumberField";
import { PALETTE_ORDER } from "../lib/palette";
import { fmtIn, UNIT_ORDER, UNITS, type Unit } from "../lib/units";
import { STORE_FAILED } from "../shell/actions";
import { resetLayout } from "../shell/panels";
import { useApp } from "../state/store";
import { sendSettings } from "./sendSettings";

/** The two geometry keys, their names in a message and their bounds (mm). */
const GEOMETRY = {
  belt_height: { name: "belt height", min: 50, max: 10000 },
  spacing: { name: "spacing", min: 0, max: 10000 },
} as const;
type GeometryKey = keyof typeof GEOMETRY;

/** Days the per-second history is kept. */
const RETENTION_MIN = 1;
const RETENTION_MAX = 365;
const RETENTION_FLASH = `retention: ${RETENTION_MIN} .. ${RETENTION_MAX} days`;

/** How long a message about this panel's controls stays (ms), as the viewer's footer. */
const FLASH_MS = 5000;
const ERROR_MS = 6000;

const FALLBACK_NOTE = "The folder beside the program is not writable; data is kept in";

type Folder = "data" | "exports" | "log";
type Choice = "units" | "time_base" | "theme" | "palette" | "geometry";

const TIME_BASES = [
  { value: "min", label: "PER MIN" },
  { value: "h", label: "PER HOUR" },
] as const;
const THEMES = [
  { value: "dark", label: "dark" },
  { value: "light", label: "light" },
  { value: "system", label: "follow Windows" },
] as const;
const PALETTES = PALETTE_ORDER.map((p) => ({ value: p, label: p }));
const UNIT_CHOICES = UNIT_ORDER.map((u) => ({ value: u, label: u }));

function toast(text: string, tone: "warn" | "bad", ms: number) {
  useApp.getState().pushToast(text, tone, ms);
}

/** Each key the engine did not take, said once. */
function toastRejected(keys: string[]) {
  for (const key of keys) toast(`${key}: value not accepted`, "warn", FLASH_MS);
}

/** A geometry value typed in the display unit, in mm as the viewer rounds it; NaN when it is not a number. */
function typedMm(v: number | null, unit: Unit): number {
  return v === null || Number.isNaN(v) ? Number.NaN : Math.round(v * UNITS[unit].f * 1000) / 1000;
}

function inRange(key: GeometryKey, mm: number): boolean {
  return mm >= GEOMETRY[key].min && mm <= GEOMETRY[key].max;
}

/** A labelled row of buttons, one per choice, the chosen one lit. */
function ChoiceRow<T extends string>({ label, value, options, disabled, onChange }: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  disabled: boolean;
  onChange(value: T): void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <span id={id} className="text-xs font-semibold tracking-wide text-muted">{label}</span>
      <div role="group" aria-labelledby={id} className="flex flex-wrap gap-1">
        {options.map((o) => (
          <Button
            key={o.value}
            aria-pressed={o.value === value}
            variant={o.value === value ? "primary" : "normal"}
            disabled={disabled}
            onClick={() => o.value !== value && onChange(o.value)}
          >
            {o.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** A line of facts: its name, its text (a dash until known) and what can be done with it. */
function Fact({ name, text, children }: { name: string; text: string | null; children?: ReactNode }) {
  return (
    <div className="grid grid-cols-[112px_minmax(0,1fr)_auto] items-center gap-2">
      <span className="text-xs font-semibold tracking-wide text-muted">{name}</span>
      <span className="num truncate text-sm text-ink" title={text ?? undefined}>{text ?? "—"}</span>
      {children ?? <span />}
    </div>
  );
}

export function Settings() {
  const settings = useApp((s) => s.settings);
  const info = useApp((s) => s.appInfo);
  /** The writes on their way, by control: each control takes no second click until answered. */
  const [pending, setPending] = useState<Partial<Record<Choice, boolean>>>({});
  const [opening, setOpening] = useState<Partial<Record<Folder, boolean>>>({});
  /** The geometry text typed and not yet applied, by key. */
  const drafts = useRef<Partial<Record<GeometryKey, string>>>({});
  /** Changed to show the stored geometry again in both fields. */
  const [fieldsKey, setFieldsKey] = useState(0);
  /** APPLY's id: leaving a geometry field for APPLY leaves its text to APPLY. */
  const applyId = useId();

  const unit = settings?.units;
  const height = settings?.belt_height;
  const spacing = settings?.spacing;
  // A field shows the stored value again when it changes (or the unit does): its draft goes.
  useEffect(() => {
    delete drafts.current.belt_height;
  }, [unit, height]);
  useEffect(() => {
    delete drafts.current.spacing;
  }, [unit, spacing]);

  if (!settings) {
    return (
      <div className="flex h-full items-center justify-center text-xs font-semibold tracking-wide text-muted">
        WAITING FOR DATA
      </div>
    );
  }
  const u = settings.units;

  async function write(choice: Choice, patch: Partial<SettingsRecord>) {
    setPending((p) => ({ ...p, [choice]: true }));
    try {
      await sendSettings(patch, toastRejected);
    } finally {
      setPending((p) => ({ ...p, [choice]: false }));
    }
  }

  function refuse(key: GeometryKey) {
    delete drafts.current[key];
    const g = GEOMETRY[key];
    toast(`${g.name}: ${fmtIn(g.min, u)} .. ${fmtIn(g.max, u)} ${u}`, "warn", FLASH_MS);
  }

  /** ENTER in a geometry field, or leaving it for anything but APPLY: that key alone. */
  function commitGeometry(key: GeometryKey, v: number | null) {
    delete drafts.current[key];
    const mm = typedMm(v, u);
    if (!inRange(key, mm)) return false;
    if (mm === settings![key]) return;
    return write("geometry", { [key]: mm });
  }

  /** The value APPLY takes for `key`: the typed one when it is good, else the stored one. */
  function applied(key: GeometryKey): number {
    const stored = settings![key];
    const text = drafts.current[key];
    if (text === undefined || text.trim() === fmtIn(stored, u)) return stored;
    const mm = typedMm(parseNumber(text), u);
    if (inRange(key, mm)) return mm;
    refuse(key);
    return stored;
  }

  /** APPLY: both geometry keys in one change. */
  async function apply() {
    const belt_height = applied("belt_height");
    const spacing = applied("spacing");
    if (belt_height !== settings!.belt_height || spacing !== settings!.spacing) {
      await write("geometry", { belt_height, spacing });
    }
    drafts.current = {};
    setFieldsKey((k) => k + 1);
  }

  function commitRetention(v: number | null) {
    if (v === null || !Number.isInteger(v) || v < RETENTION_MIN || v > RETENTION_MAX) return false;
    if (v === settings!.retention_days) return;
    return sendSettings({ retention_days: v }, toastRejected);
  }

  async function open(kind: Folder) {
    setOpening((o) => ({ ...o, [kind]: true }));
    try {
      await backend().invoke("open_folder", { kind });
    } catch (err) {
      toast(String(err), "bad", ERROR_MS);
    } finally {
      setOpening((o) => ({ ...o, [kind]: false }));
    }
  }

  function geometryField(key: GeometryKey, label: string) {
    return (
      <NumberField
        key={`${key}-${fieldsKey}`}
        label={`${label}  (${u})`}
        value={settings![key]}
        format={(mm) => fmtIn(mm, u)}
        commitOnBlur={(e) => (e.relatedTarget as HTMLElement | null)?.id !== applyId}
        onText={(text) => {
          drafts.current[key] = text;
        }}
        onCommit={(v) => commitGeometry(key, v)}
        onRefuse={() => refuse(key)}
        className="w-28"
      />
    );
  }

  return (
    <div className="flex min-h-full flex-col gap-2 p-2">
      <Card title="GEOMETRY">
        <div className="flex flex-wrap items-end gap-2">
          {geometryField("belt_height", "BELT HEIGHT")}
          {geometryField("spacing", "SPACING")}
          <Button id={applyId} variant="primary" disabled={pending.geometry} onClick={() => void apply()}>
            APPLY
          </Button>
        </div>
      </Card>

      <Card title="DISPLAY">
        <div className="flex flex-wrap items-end gap-4">
          <ChoiceRow
            label="UNITS"
            value={u}
            options={UNIT_CHOICES}
            disabled={!!pending.units}
            onChange={(units) => void write("units", { units })}
          />
          <ChoiceRow
            label="TIME BASE"
            value={settings.time_base}
            options={TIME_BASES}
            disabled={!!pending.time_base}
            onChange={(time_base) => void write("time_base", { time_base })}
          />
          <ChoiceRow
            label="THEME"
            value={settings.theme}
            options={THEMES}
            disabled={!!pending.theme}
            onChange={(theme) => void write("theme", { theme })}
          />
          <ChoiceRow
            label="PALETTE"
            value={settings.palette}
            options={PALETTES}
            disabled={!!pending.palette}
            onChange={(palette) => void write("palette", { palette })}
          />
          <div className="flex flex-col gap-1">
            <span className="text-xs font-semibold tracking-wide text-muted">LAYOUT</span>
            <Button onClick={resetLayout}>Reset layout</Button>
          </div>
        </div>
      </Card>

      <Card title="DATA">
        <div className="flex flex-col gap-2">
          <Fact name="DATA FOLDER" text={info?.data_dir ?? null}>
            <Button disabled={opening.data} onClick={() => void open("data")}>OPEN FOLDER</Button>
          </Fact>
          {info?.fallback && (
            <p className="text-xs text-warn">{`${FALLBACK_NOTE} ${info.data_dir}`}</p>
          )}
          {info?.store_ok === false && <p className="text-xs text-bad">{STORE_FAILED}</p>}
          <Fact name="EXPORTS FOLDER" text={info?.exports_dir ?? null}>
            <Button disabled={opening.exports} onClick={() => void open("exports")}>OPEN FOLDER</Button>
          </Fact>
          <Fact name="LOG FILE" text={info?.log_path ?? null}>
            <Button disabled={opening.log} onClick={() => void open("log")}>OPEN</Button>
          </Fact>
          <div className="flex items-end gap-2">
            <NumberField
              label="RETENTION  (days)"
              value={settings.retention_days}
              onCommit={commitRetention}
              onRefuse={() => toast(RETENTION_FLASH, "warn", FLASH_MS)}
              className="w-28"
            />
            <span className="pb-2 text-xs text-muted">per-second history; the minute log is kept for good</span>
          </div>
        </div>
      </Card>

      <Card title="ABOUT">
        <div className="flex flex-col gap-2">
          <Fact name="VERSION" text={info?.version ?? null} />
          <Fact name="BUILD" text={info?.build ?? null} />
          <Fact
            name="ENGINE"
            text={info && (info.webview2_version === null ? "WebView2 not found" : `WebView2 ${info.webview2_version}`)}
          />
          {info?.engine_bundled && <p className="text-xs text-muted">engine bundled</p>}
        </div>
      </Card>
    </div>
  );
}
