// A button that opens a small box of choices and settings under it.

import { Check, ChevronDown } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export interface MenuProps {
  /** The text of the button; with an icon, its name. */
  label: string;
  icon?: ReactNode;
  children: ReactNode;
  /** The side of the button the box lines up with. */
  align?: "left" | "right";
}

/** Closes the menu an item stands in. */
const CloseMenu = createContext<() => void>(() => {});

/** The function that closes the menu around a component, for a form in its box. */
export function useCloseMenu(): () => void {
  return useContext(CloseMenu);
}

/** The box closes on Escape, on a click outside and after a selection; Escape and a selection give the focus back. */
export function Menu({ label, icon, children, align = "right" }: MenuProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const giveBack = useRef(false);

  function close() {
    giveBack.current = true;
    setOpen(false);
  }

  useEffect(() => {
    if (!open) {
      // Only now, with the box gone: leaving a field while it is there would take its text.
      if (giveBack.current) button.current?.focus();
      giveBack.current = false;
      return;
    }
    box.current?.focus();
    // On the way down, so that Escape does not reach the window's keys.
    function onKey(e: globalThis.KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      close();
    }
    // A click, not the press before it: a field left by the press takes its text first.
    function onClick(e: MouseEvent) {
      if (root.current && !e.composedPath().includes(root.current)) setOpen(false);
    }
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("click", onClick);
    };
  }, [open]);

  /** The arrows go round the items; Space presses the focused button and not the window's Space. */
  function keys(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === " " && e.target instanceof HTMLButtonElement) e.stopPropagation();
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])')];
    if (items.length === 0) return;
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "ArrowDown" ? at + 1 : (at < 0 ? items.length : at) - 1;
    items[(next + items.length) % items.length].focus();
  }

  return (
    <div ref={root} className="relative inline-flex">
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={icon ? label : undefined}
        title={icon ? label : undefined}
        onClick={() => setOpen(!open)}
        className={`inline-flex h-8 items-center justify-center gap-1 rounded-sm text-xs font-semibold tracking-wide transition-colors duration-150 hover:bg-line-soft hover:text-ink ${
          icon ? "w-8 text-muted" : "border border-control-line bg-control px-3 text-ink"
        }`}
      >
        {icon ?? (
          <>
            {label}
            <ChevronDown size={14} strokeWidth={1.7} aria-hidden="true" />
          </>
        )}
      </button>
      {open && (
        <div
          ref={box}
          role="menu"
          aria-label={label}
          tabIndex={-1}
          onKeyDown={keys}
          className={`absolute top-full z-20 mt-1 flex w-max max-w-80 flex-col gap-1 rounded-md border border-line bg-surface p-2 text-ink shadow-xl outline-none ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          <CloseMenu value={close}>{children}</CloseMenu>
        </div>
      )}
    </div>
  );
}

export interface MenuItemProps {
  children: ReactNode;
  onSelect(): void;
  /** Given: the item is a choice, chosen or not. */
  checked?: boolean;
  disabled?: boolean;
}

export function MenuItem({ children, onSelect, checked, disabled }: MenuItemProps) {
  const close = useCloseMenu();
  return (
    <button
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => {
        close();
        onSelect();
      }}
      className="flex min-h-8 items-center gap-2 rounded-sm px-2 text-left text-sm transition-colors duration-150 hover:bg-line-soft disabled:opacity-50"
    >
      {checked !== undefined && (
        <Check size={16} strokeWidth={2} aria-hidden="true" className={checked ? "text-accent" : "invisible"} />
      )}
      {children}
    </button>
  );
}
