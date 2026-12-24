// The question asked before something that cannot be undone: a small box in the middle, the
// action named on its button.

import { useId, useMemo, useRef } from "react";
import { Button } from "../components/Button";
import { usePending } from "../lib/usePending";
import { useApp, type DialogSpec } from "../state/store";
import { ERROR_MS } from "./actions";
import { boxKeys, useFocusInside } from "./useModal";

let nextKey = 1;

export function Dialog() {
  const spec = useApp((s) => s.dialog);
  // Each question has a box of its own, so that one asked by the action of another starts afresh.
  const key = useMemo(() => nextKey++, [spec]);
  return spec && <DialogBox key={key} spec={spec} />;
}

function DialogBox({ spec }: { spec: DialogSpec }) {
  const titleId = useId();
  const textId = useId();
  const box = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const close = useApp((s) => s.closeDialog);
  const [pending, run] = usePending<DialogSpec>();
  useFocusInside(cancel);

  async function act() {
    try {
      await spec.onConfirm();
    } catch (err) {
      useApp.getState().pushToast(String(err), "bad", ERROR_MS);
    }
    // The action may have asked the next question, or this one was cancelled meanwhile.
    if (useApp.getState().dialog === spec) close();
  }

  function start() {
    // The button is disabled while the action runs and would drop the focus.
    box.current?.focus();
    void run(spec, act);
  }

  return (
    <div
      // A press beside the dialog leaves the focus where it is.
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) e.preventDefault();
      }}
      className="fixed inset-x-0 top-10 bottom-0 z-[950] flex animate-dim-in items-center justify-center bg-black/40"
    >
      <div
        ref={box}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={textId}
        onKeyDown={boxKeys}
        className="flex w-96 flex-col gap-4 rounded-lg border border-line bg-surface p-4 text-ink shadow-xl outline-none"
      >
        <h2 id={titleId} className="text-md font-semibold">{spec.title}</h2>
        <p id={textId} className="text-sm text-ink-2">{spec.text}</p>
        <div className="flex justify-end gap-2">
          <Button ref={cancel} onClick={close}>Cancel</Button>
          <Button
            variant={spec.tone === "bad" ? "bad" : "primary"}
            disabled={pending.has(spec)}
            onClick={start}
          >
            {spec.action}
          </Button>
        </div>
      </div>
    </div>
  );
}
