// What can be done with a recording, at the end of its row.

import { backend } from "../../backend";
import type { DataColumn } from "../../backend/types";
import { Button } from "../../components/Button";
import { ERROR_MS } from "../../shell/actions";
import { useApp } from "../../state/store";
import type { Row } from "./cells";

/** Sends a command; a failure is toasted. */
function send(cmd: string, args: Record<string, unknown>, then?: () => void) {
  backend()
    .invoke(cmd, args)
    .then(then)
    .catch((err: unknown) => {
      useApp.getState().pushToast(String(err), "bad", ERROR_MS);
    });
}

export function RecordingActions({ columns, row, onDeleted }: {
  columns: readonly DataColumn[];
  row: Row;
  /** The recording is out of the database. */
  onDeleted(): void;
}) {
  const value = (key: string) => row[columns.findIndex((c) => c.key === key)] ?? null;
  const [id, path] = [value("id"), value("path")];

  function remove() {
    useApp.getState().confirm({
      title: "Delete the recording",
      text: `${value("title") ?? "The recording"} and its file are removed.`,
      action: "Delete",
      tone: "bad",
      // The dialog toasts a failure.
      onConfirm: () =>
        backend()
          .invoke("recording_delete", { id })
          .then(onDeleted),
    });
  }

  return (
    <span className="flex gap-1">
      <Button
        variant="quiet"
        className="px-2! text-accent!"
        onClick={() => send("source_connect", { kind: "replay", path }, () => useApp.getState().setPage("live"))}
      >
        Replay
      </Button>
      <Button variant="quiet" className="px-2!" onClick={() => send("open_folder", { kind: "recordings" })}>
        Open folder
      </Button>
      <Button variant="quiet" className="px-2! text-bad!" onClick={remove}>Delete</Button>
    </span>
  );
}
