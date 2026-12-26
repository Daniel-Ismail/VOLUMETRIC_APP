// The status line: the frame counts, the engine's footer item in its tone with every other
// warning in force in its own, where the data is kept, and the key hints.

import { TONE_TEXT } from "../components/tone";
import { withSeparators } from "../lib/format";
import { useApp } from "../state/store";

const KEY_HINTS = "Space pause · R reset view · M alerts · D history · E export · A adjust · ";

/** Between the warnings, as between the parts of their texts. */
const SEP = "  ·  ";

/** The engine's footer item while it has nothing else to say: the counts shown at the left. */
const FRAME_COUNTS = /^frames \d+ {2}· {2}bad \d+$/;

export function StatusBar() {
  const frames = useApp((s) => s.snapshot?.frames_total ?? 0);
  const bad = useApp((s) => s.snapshot?.bad_frames ?? 0);
  const footer = useApp((s) => s.snapshot?.warnings.footer ?? null);
  const active = useApp((s) => s.snapshot?.warnings.active);
  const info = useApp((s) => s.appInfo);
  const item = footer && !FRAME_COUNTS.test(footer[0]) ? footer[0] : "";
  // The engine's item may itself be a warning (blocked zones, tracking): it is shown once.
  const others = (active ?? []).filter((w) => w.text !== item);
  return (
    <footer className="flex h-7 shrink-0 items-center gap-4 border-t border-line bg-chrome px-3 text-xs text-muted">
      <span className="num shrink-0">
        {`frames ${withSeparators(String(frames))} · bad ${withSeparators(String(bad))}`}
      </span>
      <span role="status" className={`num min-w-0 flex-1 truncate whitespace-pre ${footer ? TONE_TEXT[footer[1]] : ""}`}>
        {item}
        {others.map((w, i) => (
          <span key={w.key}>
            {(item || i > 0) && <span className="text-muted">{SEP}</span>}
            <span className={TONE_TEXT[w.tone]}>{w.text}</span>
          </span>
        ))}
      </span>
      {info && (
        <span className="shrink-0" title={info.data_dir}>
          {info.fallback ? "data in local app data" : "data beside the exe"}
        </span>
      )}
      <span className="flex h-full shrink-0 items-center whitespace-pre">
        {KEY_HINTS}
        <button
          type="button"
          aria-label="Keyboard shortcuts"
          onClick={() => useApp.getState().openSheet("shortcuts")}
          className="h-full transition-colors duration-150 hover:text-ink focus-visible:-outline-offset-2"
        >
          ? keys
        </button>
      </span>
    </footer>
  );
}
