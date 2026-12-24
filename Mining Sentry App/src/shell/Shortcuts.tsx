// The sheet of keys, opened by ?.

import { KEY_TABLE } from "../lib/keys";
import { Sheet } from "./Sheet";

export function Shortcuts() {
  return (
    <Sheet id="shortcuts" title="Keyboard shortcuts">
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 p-2">
        {KEY_TABLE.map(([key, action]) => (
          <div key={key} className="contents">
            <dt>
              <kbd className="num inline-flex min-w-12 justify-center rounded-sm border border-control-line bg-control px-2 py-1 text-xs font-semibold text-ink">
                {key}
              </kbd>
            </dt>
            <dd className="m-0 text-base text-ink">{action}</dd>
          </div>
        ))}
      </dl>
    </Sheet>
  );
}
