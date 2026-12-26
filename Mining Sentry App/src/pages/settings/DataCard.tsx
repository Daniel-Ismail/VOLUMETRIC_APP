// Where the data is kept and for how long, the state of the database, and the import of the
// Python viewer's files.

import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { NumberField } from "../../components/NumberField";
import { Section } from "../../components/Section";
import { fmtBytes } from "../../lib/format";
import { usePending } from "../../lib/usePending";
import { importFile, openFolder, STORE_FAILED, type Folder } from "../../shell/actions";
import { useApp } from "../../state/store";
import { Fact } from "./Fact";
import { flash, save } from "../../lib/save";

/** Days the per-second history is kept. */
const RETENTION_MIN = 1;
const RETENTION_MAX = 365;
const RETENTION_FLASH = `retention: ${RETENTION_MIN} .. ${RETENTION_MAX} days`;
const FALLBACK_NOTE = "Data beside the program could not be written; this folder is used instead.";

/** The recordings lie in a folder of the data folder. */
function recordingsDir(dataDir: string): string {
  return `${dataDir}${dataDir.includes("\\") ? "\\" : "/"}recordings`;
}

function Retention({ days }: { days: number }) {
  function commit(v: number | null, waiting: boolean) {
    if (v === null || !Number.isInteger(v) || v < RETENTION_MIN || v > RETENTION_MAX) return false;
    if (v === days && !waiting) return;
    return save({ retention_days: v });
  }
  return (
    <div className="flex items-end gap-2">
      <NumberField
        label="Retention (days)"
        value={days}
        onCommit={commit}
        onRefuse={() => flash(RETENTION_FLASH)}
        className="w-28"
      />
      <span className="pb-2 text-xs text-muted">per-second history; the minute log is kept for good</span>
    </div>
  );
}

/** The Python viewer's files: the command that takes each, its button and its dialog. */
const IMPORTS = [
  {
    cmd: "import_viewer_settings",
    label: "Import settings and tare…",
    file: {
      title: "Import settings and tare",
      extensions: ["json"],
      filterName: "Viewer settings (mining_sentry.json)",
    },
  },
  {
    cmd: "import_viewer_history",
    label: "Import volume history…",
    file: {
      title: "Import volume history",
      extensions: ["csv"],
      filterName: "Viewer volume history (mining_sentry_volume.csv)",
    },
  },
];

function ViewerImport() {
  const [pending, run] = usePending<string>();
  return (
    <Section title="From the Python viewer" className="gap-2!">
      <div className="flex flex-wrap gap-2">
        {IMPORTS.map(({ cmd, label, file }) => (
          <Button key={cmd} disabled={pending.has(cmd)} onClick={() => void run(cmd, () => importFile(cmd, file))}>
            {label}
          </Button>
        ))}
      </div>
    </Section>
  );
}

export function DataCard() {
  const days = useApp((s) => s.settings?.retention_days);
  const info = useApp((s) => s.appInfo);
  const [pending, run] = usePending<Folder>();

  function folder(name: string, kind: Folder, path: string | undefined) {
    return (
      <Fact name={name} text={path ?? null}>
        <Button
          aria-label={`Open the ${kind} folder`}
          disabled={pending.has(kind)}
          onClick={() => void run(kind, () => openFolder(kind))}
        >
          Open
        </Button>
      </Fact>
    );
  }

  return (
    <Card id="data" title="Data">
      {days !== undefined && <Retention days={days} />}
      {folder("Data", "data", info?.data_dir)}
      {info?.fallback && <p className="text-xs text-muted">{FALLBACK_NOTE}</p>}
      {folder("Exports", "exports", info?.exports_dir)}
      {folder("Recordings", "recordings", info ? recordingsDir(info.data_dir) : undefined)}
      <div className="grid min-h-8 grid-cols-[88px_minmax(0,1fr)] items-center gap-2 text-sm">
        <span className="text-xs font-semibold tracking-wide text-muted">Database</span>
        {info?.store_ok === false ? (
          <span className="text-bad">{STORE_FAILED}</span>
        ) : (
          <span className={info ? "text-ok" : "text-ink"}>{info ? `open · ${fmtBytes(info.data_bytes)}` : "—"}</span>
        )}
      </div>
      <ViewerImport />
    </Card>
  );
}
