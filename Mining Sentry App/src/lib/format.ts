// Number texts of the screen, digit for digit as the viewer writes them (Python's format
// rules): correctly rounded on the exact binary value, exact ties to the even digit.

/** |x| (finite) as an odd whole `mant` times 2 to the `exp`; mant 0 for zero. */
function binary(x: number): { mant: bigint; exp: number } {
  const bits = new BigUint64Array(new Float64Array([x]).buffer)[0];
  const biased = Number((bits >> 52n) & 0x7ffn);
  let mant = bits & 0xfffffffffffffn;
  let exp = biased === 0 ? -1074 : biased - 1075;
  if (biased !== 0) mant |= 1n << 52n;
  if (mant === 0n) return { mant, exp: 0 };
  while ((mant & 1n) === 0n) {
    mant >>= 1n;
    exp += 1;
  }
  return { mant, exp };
}

/**
 * Binary digits after the point in the exact value of `x` (finite): 0 for a whole number,
 * 1 for 12.5, 55 for 0.1 and so on. The exact decimal expansion of `x` has as many digits
 * after the point, the last of them a 5.
 */
function fractionBits(x: number): number {
  return Math.max(0, -binary(x).exp);
}

/** |x| (finite) with `dec` decimals from its exact decimal expansion, ties to even; for any `dec`. */
function exactFixed(x: number, dec: number): string {
  const { mant, exp } = binary(x);
  // |x| = digits / 10^k exactly.
  const k = Math.max(0, -exp);
  let digits = exp >= 0 ? mant << BigInt(exp) : mant * 5n ** BigInt(k);
  if (k > dec) {
    const unit = 10n ** BigInt(k - dec);
    const rest = digits % unit;
    digits /= unit;
    if (2n * rest > unit || (2n * rest === unit && digits % 2n === 1n)) digits += 1n;
  } else {
    digits *= 10n ** BigInt(dec - k);
  }
  const text = digits.toString().padStart(dec + 1, "0");
  return dec > 0 ? `${text.substring(0, text.length - dec)}.${text.substring(text.length - dec)}` : text;
}

/** `s` with its last digit one lower; the digit is odd, so nothing borrows. */
function lowerLastDigit(s: string): string {
  return s.substring(0, s.length - 1) + String(Number(s.charAt(s.length - 1)) - 1);
}

/**
 * `x` with `dec` decimals as Python's `.{dec}f` writes it: correctly rounded, exact ties to
 * even; "nan", "inf" and "-inf" when not finite.
 */
export function fmtFixed(x: number, dec: number): string {
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x > 0 ? "inf" : "-inf";
  const sign = x < 0 || Object.is(x, -0) ? "-" : "";
  const a = Math.abs(x);
  // toFixed answers with an exponent from 1e21 on and takes at most 100 decimals.
  if (a >= 1e21 || dec > 100) return sign + exactFixed(a, dec);
  // Otherwise it is exact except on a tie, which it settles upwards.
  let s = a.toFixed(dec);
  if (fractionBits(a) === dec + 1 && Number(s.charAt(s.length - 1)) % 2 === 1) s = lowerLastDigit(s);
  return sign + s;
}

/** Comma thousands separators in the whole part of a plain number text ("1234.5" -> "1,234.5"). */
export function withSeparators(s: string): string {
  const sign = s.startsWith("-") ? "-" : "";
  const [int, frac] = s.substring(sign.length).split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return sign + grouped + (frac === undefined ? "" : `.${frac}`);
}

/** Trailing zeros of the decimals and a bare decimal point dropped. */
function stripZeros(s: string): string {
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

/** Decimal exponent of |x| (x finite and not zero). */
function exponent(x: number): number {
  return Math.floor(Math.log10(Math.abs(x)));
}

/** Number for the screen: `sig` significant digits, thousands separators, never an exponent; "—" when not finite. */
export function fmtSig(x: number, sig = 4): string {
  if (!Number.isFinite(x)) return "—";
  if (x === 0) return "0";
  const dec = Math.max(0, sig - 1 - exponent(x));
  return stripZeros(withSeparators(fmtFixed(x, dec)));
}

/**
 * Number for a text box: up to `sig` significant digits, the whole part never rounded, no
 * separators and no exponent, so what is shown can be typed back unchanged; "" when not finite.
 */
export function fmtPlain(x: number, sig = 5): string {
  if (!Number.isFinite(x)) return "";
  if (x === 0) return "0";
  const dec = Math.max(0, sig - 1 - Math.max(0, exponent(x)));
  return stripZeros(fmtFixed(x, dec));
}

/** {@link fmtSig}, but large numbers take a k or M suffix so they fit a key-figure tile ("936k", "1.66M"). */
export function fmtCompact(x: number, sig = 4): string {
  if (Number.isFinite(x) && Math.abs(x) >= 999_999.5) return `${fmtSig(x / 1e6, 3)}M`;
  if (Number.isFinite(x) && Math.abs(x) >= 99_999.5) return `${withSeparators(fmtFixed(x / 1e3, 0))}k`;
  return fmtSig(x, sig);
}

/**
 * `x` as Python's `.{sig}g` writes it: `sig` significant digits, trailing zeros dropped, the
 * exponent form ("1.23457e-05", "1e+06") when the rounded exponent is below −4 or from `sig` on.
 */
export function fmtGeneral(x: number, sig: number): string {
  if (!Number.isFinite(x)) return fmtFixed(x, 0);
  if (x === 0) return Object.is(x, -0) ? "-0" : "0";
  // The exponent is taken after rounding, so 999999.5 at six digits is 1e+06. A tie settled
  // upwards by toExponential only moves the exponent where ties to even would too.
  const sci = Math.abs(x).toExponential(sig - 1);
  const exp = Number(sci.substring(sci.indexOf("e") + 1));
  if (exp >= -4 && exp < sig) return stripZeros(fmtFixed(x, sig - 1 - exp));
  let mantissa = sci.substring(0, sci.indexOf("e"));
  const shift = sig - 1 - exp;
  const tie =
    shift >= 0
      ? fractionBits(x) === shift + 1
      : Number.isInteger(x) && BigInt(Math.abs(x)) % 10n ** BigInt(-shift) === 5n * 10n ** BigInt(-shift - 1);
  // A bare "1" is a tie carried over into the next power of ten (9.5 -> 1e+01): already even.
  if (tie && mantissa !== "1" && Number(mantissa.charAt(mantissa.length - 1)) % 2 === 1) mantissa = lowerLastDigit(mantissa);
  const sign = x < 0 ? "-" : "";
  return `${sign}${stripZeros(mantissa)}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
}

/** `x` as Python's `format(x, ".6g")`: the numbers of the volume log file. */
export function g6(x: number): string {
  return fmtGeneral(x, 6);
}

/** A size in bytes for the screen: "12 kB", "340 MB", "1.2 GB" (powers of ten; at least 1 kB when not 0). */
export function fmtBytes(bytes: number): string {
  if (bytes < 999_500) return `${bytes > 0 ? Math.max(1, Math.round(bytes / 1e3)) : 0} kB`;
  if (bytes < 999_500_000) return `${Math.round(bytes / 1e6)} MB`;
  return `${withSeparators((bytes / 1e9).toFixed(1))} GB`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function two(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * An instant (Unix ms, as the engine stamps the snapshots from the local clock) on the local
 * clock: "09:02:07".
 */
export function clockText(ms: number): string {
  const d = new Date(ms);
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

/** An instant (Unix ms) with its day on the local clock: "2026-12-24 09:02:07". */
export function clockDateText(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${clockText(ms)}`;
}

/** When something began: "07:12" on the local day of `nowMs`, else "23 Dec 07:12" (both Unix ms). */
export function sinceText(ms: number, nowMs: number): string {
  const time = clockText(ms).substring(0, 5);
  const d = new Date(ms);
  if (d.toDateString() === new Date(nowMs).toDateString()) return time;
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${time}`;
}

/** How long something lasted, to the second below an hour: "12 s", "3 min 05 s", "1 h 02 min". */
export function durationText(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s} s`;
  const min = Math.floor(s / 60);
  if (min < 60) return `${min} min ${two(s % 60)} s`;
  return `${Math.floor(min / 60)} h ${two(min % 60)} min`;
}

/** A caption the engine writes in capitals as a sentence: "LOAD CENTRE" is "Load centre". */
export function sentenceCase(caption: string): string {
  return caption.charAt(0).toUpperCase() + caption.substring(1).toLowerCase();
}

/** A span in its two largest units: "12 s", "41 min", "3 h 41 min", "2 d 3 h". */
export function liveTimeText(seconds: number): string {
  const s = Math.floor(seconds);
  if (s < 60) return `${s} s`;
  const min = Math.floor(s / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ${min % 60} min`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}
