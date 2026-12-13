// The status line: the engine's footer item in its tone, then every other warning in force in
// its own tone, the data folder when it is not the one beside the exe, and the key hints.

import { TONE_TEXT } from "../components/tone";
import { useApp } from "../state/store";

export const KEY_HINTS = "SPACE pause · R reset · M monitor · D dashboard · E export · ? keys";

/** Between the items of the status line, as between the parts of every other text. */
const SEP = "  ·  ";

export function Footer() {
  const footer = useApp((s) => s.snapshot?.warnings.footer ?? null);
  const active = useApp((s) => s.snapshot?.warnings.active);
  const info = useApp((s) => s.appInfo);
  // The engine's item may itself be a warning (blocked zones, tracking): it is shown once.
  const others = (active ?? []).filter((w) => w.text !== footer?.[0]);
  return (
    <footer className="flex h-8 shrink-0 items-center gap-4 border-t border-line bg-bg px-2 text-xs">
      <span role="status" className={`num min-w-0 flex-1 truncate whitespace-pre ${footer ? TONE_TEXT[footer[1]] : ""}`}>
        {footer?.[0] ?? ""}
        {others.map((w, i) => (
          <span key={w.key}>
            {(footer?.[0] || i > 0) && <span className="text-muted">{SEP}</span>}
            <span className={TONE_TEXT[w.tone]}>{w.text}</span>
          </span>
        ))}
      </span>
      {info?.fallback && (
        <span className="truncate text-warn" title={info.data_dir}>
          {`data folder ${info.data_dir} (data beside the exe cannot be written)`}
        </span>
      )}
      <span className="shrink-0 text-muted">{KEY_HINTS}</span>
    </footer>
  );
}
