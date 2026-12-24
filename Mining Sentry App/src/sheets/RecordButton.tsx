// Starts and stops the recording of the frames; which of the two follows the snapshot.

import { Circle, Square } from "lucide-react";
import { Button } from "../components/Button";
import { usePending } from "../lib/usePending";
import { runAndTell } from "../shell/actions";
import { useApp } from "../state/store";

export function RecordButton({ onAnswered }: {
  /** The app has answered, taken or not. */
  onAnswered?(): void;
}) {
  const recording = useApp((s) => s.snapshot?.recording ?? false);
  // No second click until the app has answered.
  const [pending, run] = usePending<"record">();
  const Icon = recording ? Square : Circle;
  return (
    <Button
      variant={recording ? "bad" : "normal"}
      disabled={pending.has("record")}
      onClick={() =>
        void run("record", () => runAndTell(recording ? "recording_stop" : "recording_start", "ok").then(onAnswered))
      }
    >
      <Icon size={12} aria-hidden="true" className={`fill-current ${recording ? "" : "text-bad"}`} />
      {recording ? "Stop" : "Record"}
    </Button>
  );
}
