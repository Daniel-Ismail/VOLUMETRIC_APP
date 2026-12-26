import { readFileSync } from "node:fs";
import { join } from "node:path";
import { clockDateText, clockText, durationText, fmtBytes, fmtCompact, fmtFixed, fmtGeneral, fmtPlain, fmtSig, g6, liveTimeText, sentenceCase, sinceText, withSeparators } from "./format";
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

test("the start of the total is a time today, with the day before it on another day", () => {
  const now = new Date(2026, 11, 24, 9, 41).getTime();
  expect(sinceText(new Date(2026, 11, 24, 7, 12).getTime(), now)).toBe("07:12");
  expect(sinceText(new Date(2026, 11, 23, 7, 12).getTime(), now)).toBe("23 Dec 07:12");
  // Midnight belongs to the day it begins; the minute before does not.
  expect(sinceText(new Date(2026, 11, 24).getTime(), now)).toBe("00:00");
  expect(sinceText(new Date(2026, 11, 23, 23, 59, 59).getTime(), now)).toBe("23 Dec 23:59");
  expect(sinceText(new Date(2026, 0, 3, 7, 5).getTime(), now)).toBe("3 Jan 07:05");
});

test("the counting time takes its two largest units", () => {
  const texts = ([0, 12.9, 59.99, 60, 41 * 60 + 59, 3600, 3 * 3600 + 41 * 60, 86_399, 86_400, 51 * 3600] as const).map(liveTimeText);
  expect(texts).toEqual([
    "0 s", "12 s", "59 s", "1 min", "41 min", "1 h 0 min", "3 h 41 min", "23 h 59 min", "1 d 0 h", "2 d 3 h",
  ]);
});

test("a wall time is written to the second", () => {
  expect(clockText(new Date(2026, 11, 24, 9, 2, 7).getTime())).toBe("09:02:07");
});

test("a wall time with its day is written year first", () => {
  expect(clockDateText(new Date(2026, 11, 24, 9, 2, 7).getTime())).toBe("2026-12-24 09:02:07");
  expect(clockDateText(new Date(2027, 0, 3).getTime())).toBe("2027-01-03 00:00:00");
});

test("a duration is written to the second, from an hour on to the minute", () => {
  const texts = ([-1, 0, 12.9, 59.99, 60, 185, 3599, 3600, 3730, 26 * 3600 + 5 * 60] as const).map(durationText);
  expect(texts).toEqual([
    "0 s", "0 s", "12 s", "59 s", "1 min 00 s", "3 min 05 s", "59 min 59 s", "1 h 00 min", "1 h 02 min", "26 h 05 min",
  ]);
});

test("a caption in capitals is written as a sentence", () => {
  expect(["LOAD CENTRE", "TOTAL", ""].map(sentenceCase)).toEqual(["Load centre", "Total", ""]);
});
