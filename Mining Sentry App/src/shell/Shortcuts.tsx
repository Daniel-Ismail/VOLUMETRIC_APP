// The sheet of keys, opened by ? or the toolbar's ? button, closed by Escape.

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { KEY_TABLE } from "../lib/keys";

export function Shortcuts({ open, onClose }: { open: boolean; onClose(): void }) {
  const closeButton = useRef<HTMLButtonElement>(null);

  // Focus moves into the sheet when it opens and back to where it was when it closes.
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButton.current?.focus();
    return () => before?.focus();
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[1001] flex items-center justify-center bg-black/40" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        className="w-96 animate-toast-in rounded-lg border border-line bg-raised p-4 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="mb-4 flex items-center justify-between">
          <h2 id="shortcuts-title" className="text-md font-bold tracking-wide text-ink">
            KEYBOARD SHORTCUTS
          </h2>
          <button
            ref={closeButton}
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-sm text-muted transition-colors duration-150 hover:bg-hover hover:text-ink"
          >
            <X size={16} />
          </button>
        </header>
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2">
          {KEY_TABLE.map(([key, action]) => (
            <div key={key} className="contents">
              <dt>
                <kbd className="num inline-flex min-w-12 justify-center rounded-sm border border-line bg-panel px-2 py-1 text-xs font-semibold text-ink">
                  {key}
                </kbd>
              </dt>
              <dd className="m-0 text-sm text-ink">{action}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
