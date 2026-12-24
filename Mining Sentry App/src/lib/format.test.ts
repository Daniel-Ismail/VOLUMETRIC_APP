import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fmtBytes, fmtCompact, fmtFixed, fmtGeneral, fmtPlain, fmtSig, g6, withSeparators } from "./format";
import {
  fromDisplayLength,
  fromDisplaySpeed,
  speedText,
  type TimeBase,
  type Unit,
  uflow,
  ulen,
  umass,
  umassRate,
  uvol,
} from "./units";

interface Case {
  name: string;
  input: Record<string, unknown>;
  expected: unknown;
}

const vectors = JSON.parse(
  readFileSync(join(__dirname, "..", "..", "tests", "vectors", "units.json"), "utf8"),
) as { cases: Case[] };

/** A number of the vector file; the string "nan" stands for NaN, which JSON cannot hold. */
function num(v: unknown): number {
  if (typeof v === "number") return v;
  if (v === "nan") return Number.NaN;
  throw new Error(`expected a number or "nan", got ${JSON.stringify(v)}`);
}

test("matches the viewer's vectors", () => {
  const formats = { fmt_sig: fmtSig, fmt_plain: fmtPlain, fmt_compact: fmtCompact } as const;
  let numbers = 0;
  let displays = 0;
  for (const { name, input, expected } of vectors.cases) {
    const fn = input.fn as string;
    if (fn in formats) {
      const got = formats[fn as keyof typeof formats](num(input.x), input.sig as number);
      expect(got, name).toBe(expected);
      numbers += 1;
    } else if (fn === "display") {
      const unit = input.unit as Unit;
      const tb = input.tbase as TimeBase;
      const flow = num(input.flow_mm3s);
      const volume = num(input.volume_mm3);
      const density = num(input.density_kgm3);
      const got = {
        speed_text: speedText(num(input.speed_mms), unit, tb),
        uflow: uflow(flow, unit, tb),
        umass_rate: umassRate(flow, density, unit, tb),
        umass: umass(volume, density, unit),
        ulen: ulen(num(input.length_mm), unit),
        uvol: uvol(volume, unit),
      };
      expect(got, name).toEqual(expected);
      displays += 1;
    }
  }
  expect(numbers).toBe(60);
  expect(displays).toBe(10);
});

test("fixed rounding is Python's", () => {
  expect(fmtFixed(12.5, 0)).toBe("12");
  expect(fmtFixed(13.5, 0)).toBe("14");
  expect(fmtFixed(2.675, 2)).toBe("2.67");
  expect(fmtFixed(1.005, 2)).toBe("1.00");
});

test("display conversions", () => {
  expect(fromDisplaySpeed(120, "m", "min")).toBe(2000);
  expect(fromDisplayLength(2.5, "in")).toBe(63.5);
});

test("exact cases checked against Python's own output", () => {
  // format(x, ".6g")
  expect(g6(1234565)).toBe("1.23456e+06");
  expect(fmtGeneral(1234565, 6)).toBe("1.23456e+06");
  expect(g6(999999.5)).toBe("1e+06");
  expect(g6(0.00001)).toBe("1e-05");
  // format(1e21, ".0f"): the exact digits, through the BigInt path from 1e21 on.
  expect(fmtFixed(1e21, 0)).toBe("1000000000000000000000");
  // format(-1234567.891, ",.3f")
  expect(withSeparators("-1234567.891")).toBe("-1,234,567.891");
});

test("a size is written in whole units, gigabytes with one decimal", () => {
  expect(fmtBytes(0)).toBe("0 kB");
  expect(fmtBytes(400)).toBe("1 kB");
  expect(fmtBytes(12_300)).toBe("12 kB");
  expect(fmtBytes(999_600)).toBe("1 MB");
  expect(fmtBytes(340_000_000)).toBe("340 MB");
  expect(fmtBytes(999_600_000)).toBe("1.0 GB");
  expect(fmtBytes(1_200_000_000)).toBe("1.2 GB");
  expect(fmtBytes(1_234_500_000_000)).toBe("1,234.5 GB");
});
