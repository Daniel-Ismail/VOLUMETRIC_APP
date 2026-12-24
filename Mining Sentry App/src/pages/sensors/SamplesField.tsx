// How many frames the averaged raw view takes: the same for every sensor.

import { NumberField, type NumberFieldProps } from "../../components/NumberField";
import { sendSettings } from "../../panels/sendSettings";
import { useApp } from "../../state/store";

/** The most frames averaged. */
const AVG_MAX = 1000;
const SAMPLES_FLASH = `samples: a whole number 1 .. ${AVG_MAX}`;
/** How long the message stays (ms), as the viewer's footer. */
const FLASH_MS = 5000;

export function SamplesField({ samples, ...field }: {
  samples: number;
} & Pick<NumberFieldProps, "label" | "aria-label" | "className">) {
  function commit(v: number | null) {
    const n = v === null ? Number.NaN : Math.trunc(v);
    if (!(n >= 1 && n <= AVG_MAX)) return false;
    if (n === samples) return;
    return sendSettings({ avg_samples: n });
  }

  return (
    <NumberField
      {...field}
      value={samples}
      onCommit={commit}
      onRefuse={() => useApp.getState().pushToast(SAMPLES_FLASH, "warn", FLASH_MS)}
    />
  );
}
