// The tare's commands, for the card and for the sheets: the reply goes to the terminal, a
// failure is toasted.

import { useCallback, useRef, useState } from "react";
import { backend } from "../../backend";
import { ERROR_MS } from "../../shell/actions";
import { useApp } from "../../state/store";
import { pendingLine, terminalLines, type Pending } from "./tareLines";

export function useTareCommands() {
  const snap = useApp((s) => s.snapshot);
  const [pending, setPending] = useState<Pending | null>(null);
  /** A command is on its way: the buttons take no second click until it is answered. */
  const [busy, setBusy] = useState(false);
  /** The same, read at once: ENTER and leaving a box can come before a re-render. */
  const sending = useRef(false);

  /** Shows `text` in the terminal until the published log moves on. */
  const show = useCallback((text: string) => {
    const now = useApp.getState().snapshot;
    if (now) setPending(pendingLine(now, text));
  }, []);

  const run = useCallback(
    async (cmd: string, args?: Record<string, unknown>) => {
      sending.current = true;
      setBusy(true);
      try {
        const b = backend();
        const reply = await (args === undefined ? b.invoke<string>(cmd) : b.invoke<string>(cmd, args));
        if (typeof reply === "string") show(reply);
      } catch (err) {
        useApp.getState().pushToast(String(err), "bad", ERROR_MS);
      } finally {
        sending.current = false;
        setBusy(false);
      }
    },
    [show],
  );

  /** Removes the tare of every sensor, once the question is answered. */
  const clear = useCallback(() => {
    useApp.getState().confirm({
      title: "Clear the tare",
      text: "Every sensor's tare is removed; heights are counted from the belt height.",
      action: "Clear tare",
      tone: "bad",
      onConfirm: () => run("tare_clear"),
    });
  }, [run]);

  return { busy, sending, lines: snap ? terminalLines(snap, pending) : [], show, run, clear };
}
