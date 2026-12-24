// The sheet of keys, opened by ?.

import { KEY_TABLE } from "../lib/keys";
import { Sheet } from "../shell/Sheet";

export function ShortcutsSheet() {
  return (
    <Sheet id="shortcuts" title="Keyboard shortcuts" width={480}>
      <div className="flex flex-col gap-4 p-2">
        <table className="w-full border-collapse text-base">
          <tbody>
            {KEY_TABLE.map(([key, action]) => (
              <tr key={key} className="border-b border-line-soft">
                <th scope="row" className="w-24 py-2 text-left font-normal">
                  <kbd className="num inline-flex min-w-12 justify-center rounded-sm border border-control-line bg-control px-2 py-1 text-xs font-semibold text-ink">
                    {key}
                  </kbd>
                </th>
                <td className="py-2 text-ink">{action}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-sm text-muted">Press ? any time to open this sheet.</p>
      </div>
    </Sheet>
  );
}
