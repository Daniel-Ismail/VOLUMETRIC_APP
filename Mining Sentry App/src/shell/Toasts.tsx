// Toasts, bottom right: each goes when its time is up or when it is clicked.

import { useEffect } from "react";
import type { Tone } from "../backend/types";
import { useApp } from "../state/store";

const EDGE: Record<Tone, string> = {
  ink: "border-l-ink",
  muted: "border-l-muted",
  ok: "border-l-ok",
  warn: "border-l-warn",
  bad: "border-l-bad",
  accent: "border-l-accent",
};

export function Toasts() {
  const toasts = useApp((s) => s.toasts);

  useEffect(() => {
    if (toasts.length === 0) return;
    const next = Math.min(...toasts.map((t) => t.until));
    const timer = setTimeout(() => {
      const now = Date.now();
      useApp.setState((s) => ({ toasts: s.toasts.filter((t) => t.until > now) }));
    }, Math.max(0, next - Date.now()));
    return () => clearTimeout(timer);
  }, [toasts]);

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed right-4 bottom-12 z-[1000] flex w-96 flex-col items-end gap-2"
    >
      {toasts.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => useApp.getState().dismissToast(t.id)}
          className={`pointer-events-auto max-w-full animate-toast-in whitespace-pre-wrap rounded-md border border-l-4 border-line bg-raised px-4 py-2 text-left text-sm font-semibold text-ink shadow-lg ${EDGE[t.tone]}`}
        >
          {t.text}
        </button>
      ))}
    </div>
  );
}
