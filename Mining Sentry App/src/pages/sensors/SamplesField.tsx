// How many frames the averaged raw view takes: the same for every sensor.

import { NumberField, type NumberFieldProps } from "../../components/NumberField";
import { flash, save } from "../settings/save";

/** The most frames averaged. */
const AVG_MAX = 1000;
const SAMPLES_FLASH = `samples: a whole number 1 .. ${AVG_MAX}`;
export function SamplesField({ samples, ...field }: {
  samples: number;
} & Pick<NumberFieldProps, "label" | "aria-label" | "className">) {
  function commit(v: number | null, waiting: boolean) {
    const n = v === null ? Number.NaN : Math.trunc(v);
    if (!(n >= 1 && n <= AVG_MAX)) return false;
    if (n === samples && !waiting) return;
    return save({ avg_samples: n });
  }

  return (
    <NumberField
      {...field}
      value={samples}
      onCommit={commit}
      onRefuse={() => flash(SAMPLES_FLASH)}
    />
  );
}
