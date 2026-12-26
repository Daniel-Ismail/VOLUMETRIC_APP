// A panel that slides over the page from the right. The title bar stays free, so the window
// can still be moved and closed.

import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { X } from "lucide-react";
import { typing } from "../lib/keys";
import { useApp } from "../state/store";
import { boxKeys, useFocusInside } from "./useModal";

/** The inputs that are moved or ticked, not typed into. */
const NO_TEXT = ["range", "checkbox"];

/**
 * A field that may hold a text not taken yet keeps Escape for itself; a list of choices, a slider
 * and a checkbox hold none.
 */
function holdsText(target: EventTarget): boolean {
  if (target instanceof HTMLInputElement && NO_TEXT.includes(target.type)) return false;
  return typing(target) && !(target instanceof HTMLSelectElement);
}

export interface SheetProps {
  /** Shown while the store's `sheet` is this id. */
  id: string;
  title: string;
  children?: ReactNode;
  /** Its width (px). */
  width?: number;
}

export function Sheet({ id, ...box }: SheetProps) {
  const open = useApp((s) => s.sheet === id);
  return open ? <SheetBox {...box} /> : null;
}

function SheetBox({ title, children, width = 560 }: Omit<SheetProps, "id">) {
  const box = useRef<HTMLDivElement>(null);
  const close = useApp((s) => s.closeSheet);
  useFocusInside(box);

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    // A dialog over the sheet goes first: the window's keys close it.
    if (e.key === "Escape" && !e.repeat && !holdsText(e.target) && useApp.getState().dialog === null) {
      e.preventDefault();
      // The window's keys must not take the same press for the card behind.
      e.stopPropagation();
      close();
      return;
    }
    boxKeys(e);
  }

  return (
    <div className="fixed inset-x-0 top-10 bottom-0 z-[900]">
      <div data-testid="sheet-dim" className="absolute inset-0 animate-dim-in bg-black/40" onClick={close} />
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        style={{ width }}
        className="absolute inset-y-0 right-0 flex max-w-full animate-sheet-in flex-col border-l border-line bg-surface text-ink shadow-xl outline-none"
      >
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-line py-2 pr-2 pl-4">
          <h2 className="text-md font-semibold">{title}</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={close}
            className="flex h-8 w-8 items-center justify-center rounded-sm text-muted transition-colors duration-150 hover:bg-line-soft hover:text-ink"
          >
            <X size={18} strokeWidth={1.7} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-auto p-2">{children}</div>
      </div>
    </div>
  );
}
