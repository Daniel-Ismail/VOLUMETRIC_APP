// Where the data is kept and for how long, and the state of the database.

import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { NumberField } from "../../components/NumberField";
import { fmtBytes } from "../../lib/format";
import { usePending } from "../../lib/usePending";
import { openFolder, STORE_FAILED, type Folder } from "../../shell/actions";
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
    </Card>
  );
}
