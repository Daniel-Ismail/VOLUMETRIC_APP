// Where the frames come from (a serial port, the simulated belt or the replay of a recording),
// the state of the link, and the recording of what arrives.

import { useEffect, useState, type ReactNode } from "react";
import { backend } from "../backend";
import type { LinkState, PortEntry } from "../backend/types";
import { Button } from "../components/Button";
import { Section } from "../components/Section";
import { Select } from "../components/Select";
import { TONE_TEXT } from "../components/tone";
import { withSeparators } from "../lib/format";
import { BAUD } from "../lib/serial";
import { usePending } from "../lib/usePending";
import { ERROR_MS, openFolder } from "../shell/actions";
import { useApp } from "../state/store";
import { RecordButton } from "./RecordButton";

/** The file dialog's filter for the frames file of a recording. */
const RECORDING_FILTER = "Frame recordings (*_frames.csv)";
/** A port's description is cut to this many characters in the list, as the viewer's. */
const DESCRIPTION_CHARS = 22;

/** Runs `work`; a failure is toasted. Resolves to its answer, or undefined on a failure. */
function told<T>(work: Promise<T>): Promise<T | undefined> {
  return work.catch((err: unknown) => {
    useApp.getState().pushToast(String(err), "bad", ERROR_MS);
    return undefined;
  });
}

/** The serial port in use: the link of a serial source reads "<port> · <state>". */
export function activePort(link: LinkState | undefined): string | null {
  if (!link || link.demo || link.replay) return null;
  const dot = link.text.indexOf(" · ");
  return dot > 0 ? link.text.substring(0, dot) : null;
}

/** A port as the list shows it: "● " when in use, then the device and its description. */
function portText(port: PortEntry, live: boolean): string {
  const desc = port.description.substring(0, DESCRIPTION_CHARS);
  return `${live ? "● " : ""}${port.device}${desc ? ` · ${desc}` : ""}`;
}

/** The choices of the port list; one empty choice says why there is none. */
function portOptions(ports: PortEntry[] | null, active: string | null) {
  if (!ports?.length) return [{ value: "", label: ports ? "NO COM PORT FOUND" : "—" }];
  return ports.map((p) => ({ value: p.device, label: portText(p, p.device === active) }));
}

/** What a line is about, cut where it is too long, with its button at the right. */
function Row({ text, className = "text-muted", children }: { text: string; className?: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span title={text} className={`min-w-0 flex-1 truncate text-sm ${className}`}>{text}</span>
      {children}
    </div>
  );
}

/** The buttons that send a command, each disabled until its answer is in. */
type Action = "scan" | "connect" | "demo" | "replay" | "exports" | "recordings";

export function ConnectionControls() {
  const link = useApp((s) => s.snapshot?.link);
  const linkTone = useApp((s) => s.snapshot?.link_pill[1] ?? "muted");
  const recording = useApp((s) => s.snapshot?.recording ?? false);
  const frames = useApp((s) => s.snapshot?.recording_frames ?? 0);
  // The board's own rate until the app has told the one it runs at.
  const baud = useApp((s) => s.appInfo?.baud ?? BAUD);
  const [ports, setPorts] = useState<PortEntry[] | null>(null);
  const [port, setPort] = useState<string | null>(null);
  const [pending, run] = usePending<Action>();
  const active = activePort(link);

  /** Lists the ports again; the port shown stays, else the one picked, the one in use or the first. */
  async function scan() {
    const list = await told(backend().invoke<PortEntry[]>("ports_list"));
    if (!list) return;
    const { snapshot, pickedPort } = useApp.getState();
    const inUse = activePort(snapshot?.link);
    const has = (d: string | null) => d !== null && list.some((p) => p.device === d);
    setPorts(list);
    setPort((prev) => (has(prev) ? prev : has(pickedPort) ? pickedPort : has(inUse) ? inUse : (list[0]?.device ?? null)));
  }

  // The list is read when the controls open; Scan and every connection read it again.
  useEffect(() => {
    void scan();
  }, []);

  async function connect(args: Record<string, unknown>) {
    await told(
      backend()
        .invoke("source_connect", args)
        .then(() => {
          // Connected, the pick has done its work; one made meanwhile stands.
          const { pickedPort } = useApp.getState();
          if (args.kind === "serial" && pickedPort === args.port) useApp.setState({ pickedPort: null });
        }),
    );
    await scan();
  }

  async function replay() {
    const path = await told(
      backend().pickFile({ title: "Play back a recording", extensions: ["csv"], filterName: RECORDING_FILTER }),
    );
    if (path) await connect({ kind: "replay", path });
  }

  function folderButton(kind: "recordings" | "exports") {
    return (
      <Button disabled={pending.has(kind)} onClick={() => void run(kind, () => openFolder(kind))}>
        {`Open ${kind} folder`}
      </Button>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Section title="Source" className="gap-2!">
        <div className="flex items-end gap-2">
          <Select
            label={`SERIAL PORT · USB-UART ${baud} 8N1`}
            value={port ?? ""}
            options={portOptions(ports, active)}
            disabled={port === null}
            onChange={(device) => {
              setPort(device);
              useApp.setState({ pickedPort: device });
            }}
            className="min-w-0 flex-1"
          />
          <Button disabled={pending.has("scan")} onClick={() => void run("scan", scan)}>Scan</Button>
          <Button
            variant="primary"
            disabled={port === null || pending.has("connect")}
            onClick={() => void run("connect", () => connect({ kind: "serial", port }))}
          >
            {port !== null && port === active ? "Reconnect" : "Connect"}
          </Button>
        </div>
        <Row text="DEMO · simulated belt" className={link?.demo ? "text-ok" : "text-muted"}>
          <Button disabled={pending.has("demo")} onClick={() => void run("demo", () => connect({ kind: "demo" }))}>
            Demo
          </Button>
        </Row>
        <Row text="REPLAY · the frames file of a recording (*_frames.csv)" className={link?.replay ? "text-ok" : "text-muted"}>
          <Button disabled={pending.has("replay")} onClick={() => void run("replay", replay)}>Replay</Button>
        </Row>
        <p className="flex min-h-8 items-center gap-2 text-sm">
          <span className="text-xs font-semibold tracking-wide text-muted">LINK</span>
          <span title={link?.text} className={`min-w-0 flex-1 truncate font-semibold ${TONE_TEXT[linkTone]}`}>
            {link?.text ?? "NOT CONNECTED"}
          </span>
        </p>
      </Section>

      <Section title="Recording" className="gap-2!">
        <Row
          text={recording ? `Recording · ${withSeparators(String(frames))} frames` : "Recording off"}
          className={recording ? "font-semibold text-bad" : "text-muted"}
        >
          <RecordButton />
        </Row>
        <div className="flex flex-wrap gap-2">
          {folderButton("recordings")}
          {folderButton("exports")}
        </div>
      </Section>
    </div>
  );
}
