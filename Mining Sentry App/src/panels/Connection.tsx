// CONNECTION: where the frames come from (a serial port, the simulated belt or the replay of
// a recording), the state of the link, and the recording of what arrives.

import { useEffect, useState, type ReactNode } from "react";
import { backend } from "../backend";
import type { LinkState, PortEntry, Tone } from "../backend/types";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { TONE_TEXT } from "../components/tone";
import { BAUD } from "../lib/serial";
import { usePending } from "../lib/usePending";
import { useApp } from "../state/store";

const CAPTION = `SERIAL PORT   ·   USB-UART  ${BAUD} 8N1`;
/** The file dialog's filter for the frames file of a recording. */
const RECORDING_FILTER = "Frame recordings (*_frames.csv)";
const DEMO_TEXT = "DEMO  ·  simulated belt";
/** A port's description is cut to this many characters in the picker, as the viewer's. */
const DESCRIPTION_CHARS = 22;
/** How long a reply and a failure stay (ms). */
const REPLY_MS = 5000;
const ERROR_MS = 6000;

function toast(text: string, tone: Tone, ms: number) {
  useApp.getState().pushToast(text, tone, ms);
}

/** Runs a command; a failure is toasted. Resolves to the reply, or undefined on a failure. */
function run<T>(cmd: string, args?: Record<string, unknown>): Promise<T | undefined> {
  const b = backend();
  return (args === undefined ? b.invoke<T>(cmd) : b.invoke<T>(cmd, args)).catch((err: unknown) => {
    toast(String(err), "bad", ERROR_MS);
    return undefined;
  });
}

/** The serial port in use: the link of a serial source reads "<port> · <state>". */
export function activePort(link: LinkState | undefined): string | null {
  if (!link || link.demo || link.replay) return null;
  const dot = link.text.indexOf(" · ");
  return dot > 0 ? link.text.substring(0, dot) : null;
}

/** A port as the picker shows it: "● " when in use, then the device and its description. */
function portText(port: PortEntry, live: boolean): string {
  const desc = port.description.substring(0, DESCRIPTION_CHARS);
  return `${live ? "● " : ""}${port.device}${desc ? `  ·  ${desc}` : ""}`;
}

/** The buttons that send a command, each disabled until its answer is in. */
type Action = "scan" | "connect" | "demo" | "replay" | "exports" | "recordings";

/** A source to pick, in the ok colour while it is the one in use. */
function SourceButton({
  live,
  disabled = false,
  onClick,
  children,
}: {
  live: boolean;
  disabled?: boolean;
  onClick(): void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex min-h-8 min-w-0 flex-1 items-center whitespace-pre rounded-sm border border-line bg-raised px-3 text-xs font-semibold tracking-wide transition-colors duration-150 ease-[cubic-bezier(.2,.8,.2,1)] hover:bg-hover disabled:opacity-50 ${
        live ? "text-ok" : "text-ink"
      }`}
    >
      {children}
    </button>
  );
}

/** A captioned row of controls. */
function Row({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-24 shrink-0 text-xs font-semibold tracking-wide text-muted">{caption}</span>
      {children}
    </div>
  );
}

export function Connection() {
  const link = useApp((s) => s.snapshot?.link);
  const linkTone = useApp((s) => s.snapshot?.link_pill[1] ?? "muted");
  const recording = useApp((s) => s.snapshot?.recording ?? false);
  const [ports, setPorts] = useState<PortEntry[] | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  /** A recording command is on its way: RECORD takes no second click until it is answered. */
  const [recordBusy, setRecordBusy] = useState(false);
  const [pending, guard] = usePending<Action>();
  const active = activePort(link);

  /** Lists the ports again; the port shown stays, else the one in use, else the first. */
  async function scan() {
    const list = await run<PortEntry[]>("ports_list");
    if (!list) return;
    const inUse = activePort(useApp.getState().snapshot?.link);
    const has = (d: string | null) => d !== null && list.some((p) => p.device === d);
    setPorts(list);
    setShown((prev) => (has(prev) ? prev : has(inUse) ? inUse : (list[0]?.device ?? null)));
  }

  // The list is read when the panel opens; SCAN and every connection read it again.
  useEffect(() => {
    void scan();
  }, []);

  const index = ports?.findIndex((p) => p.device === shown) ?? -1;
  const port = ports && index >= 0 ? ports[index] : null;
  const live = port !== null && port.device === active;

  function step(k: number) {
    if (!ports?.length) {
      void scan();
      return;
    }
    setShown(ports[(Math.max(index, 0) + k + ports.length) % ports.length].device);
  }

  async function connect(args: Record<string, unknown>) {
    await run("source_connect", args);
    await scan();
  }

  async function replay() {
    const path = await backend().pickFile({
      title: "Play back a recording",
      extensions: ["csv"],
      filterName: RECORDING_FILTER,
    });
    if (path !== null) await connect({ kind: "replay", path });
  }

  async function record() {
    setRecordBusy(true);
    try {
      const reply = await run<string>(recording ? "recording_stop" : "recording_start");
      if (reply !== undefined) toast(reply, "ok", REPLY_MS);
    } finally {
      setRecordBusy(false);
    }
  }

  return (
    <div className="flex min-h-full flex-col gap-2 p-2">
      <Card title="SOURCE">
        <p className="whitespace-pre text-xs font-bold tracking-wide text-muted">{CAPTION}</p>
        <div className="flex items-center gap-1">
          <Button title="previous port" onClick={() => step(-1)}>◀</Button>
          <SourceButton live={live} onClick={() => step(1)}>
            {port ? portText(port, live) : ports ? "NO COM PORT FOUND" : "—"}
          </SourceButton>
          <Button title="next port" onClick={() => step(1)}>▶</Button>
          <Button disabled={pending.has("scan")} onClick={() => void guard("scan", scan)}>
            SCAN
          </Button>
          <Button
            variant="primary"
            disabled={port === null || pending.has("connect")}
            onClick={() => port && void guard("connect", () => connect({ kind: "serial", port: port.device }))}
          >
            {live ? "RECONNECT" : "CONNECT"}
          </Button>
        </div>
        <Row caption="DEMO">
          <SourceButton
            live={link?.demo ?? false}
            disabled={pending.has("demo")}
            onClick={() => void guard("demo", () => connect({ kind: "demo" }))}
          >
            {DEMO_TEXT}
          </SourceButton>
        </Row>
        <Row caption="REPLAY">
          <span className="min-w-0 flex-1 text-xs text-muted">the frames file of a recording (*_frames.csv)</span>
          <Button disabled={pending.has("replay")} onClick={() => void guard("replay", replay)}>
            OPEN RECORDING
          </Button>
        </Row>
        <Row caption="LINK">
          <span className={`num min-w-0 flex-1 whitespace-pre text-sm font-semibold ${TONE_TEXT[linkTone]}`}>
            {link?.text ?? "NOT CONNECTED"}
          </span>
        </Row>
      </Card>

      <Card title="RECORDING">
        <Row caption="FRAMES">
          <Button variant={recording ? "bad" : "normal"} disabled={recordBusy} onClick={() => void record()}>
            {recording ? "■  STOP RECORDING" : "●  RECORD"}
          </Button>
        </Row>
        <Row caption="EXPORTS">
          <Button
            aria-label="OPEN FOLDER exports"
            disabled={pending.has("exports")}
            onClick={() => void guard("exports", () => run("open_folder", { kind: "exports" }))}
          >
            OPEN FOLDER
          </Button>
        </Row>
        <Row caption="RECORDINGS">
          <Button
            aria-label="OPEN FOLDER recordings"
            disabled={pending.has("recordings")}
            onClick={() => void guard("recordings", () => run("open_folder", { kind: "recordings" }))}
          >
            OPEN FOLDER
          </Button>
        </Row>
      </Card>
    </div>
  );
}
