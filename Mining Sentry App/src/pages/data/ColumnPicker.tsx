// The menu that shows and hides the columns of the data grid.

import type { DataColumn, DataTab } from "../../backend/types";
import { Menu } from "../../components/Menu";
import type { TimeBase, Unit } from "../../lib/units";
import { columnTitle } from "./cells";
import { TIME_KEY } from "./columns";
import { Check } from "./FilterPopover";

export interface ColumnPickerProps {
  tab: DataTab;
  columns: readonly DataColumn[];
  /** The keys of the columns shown. */
  visible: readonly string[];
  unit: Unit;
  tb: TimeBase;
  onPick(keys: string[]): void;
}

/** The menu stays open while columns are ticked; the time column cannot be hidden. */
export function ColumnPicker({ tab, columns, visible, unit, tb, onPick }: ColumnPickerProps) {
  const time = TIME_KEY[tab];
  function toggle(key: string) {
    onPick(columns.map((c) => c.key).filter((k) => (k === key ? !visible.includes(k) : visible.includes(k))));
  }
  return (
    <Menu label={`Columns ${visible.length} of ${columns.length}`}>
      <div className="flex max-h-96 flex-col overflow-y-auto">
        {columns.map((c) => (
          <Check
            key={c.key}
            label={columnTitle(c, unit, tb)}
            checked={visible.includes(c.key)}
            disabled={c.key === time}
            onChange={() => toggle(c.key)}
          />
        ))}
      </div>
    </Menu>
  );
}
