// BSON `$numberDecimal` values (EQUALITY_DECIMAL, D38). Without @ecson/bson the core ECSON codec reads
// them as unknown tags; their text follows the "From String" grammar of the decimal128 spec, and only
// values that Decimal128 holds exactly are valid, as @ecson/bson reads them.

/** A decimal by value: NaN, an infinity, or `digits × 10^exp` with no leading or trailing zeros ("" is zero). */
export type Decimal =
  | { readonly kind: "nan" }
  | { readonly kind: "infinity"; readonly negative: boolean }
  | { readonly kind: "finite"; readonly negative: boolean; readonly digits: string; readonly exp: number };

const MAX_DIGITS = 34;
const EXP_MIN = -6176;
const EXP_MAX = 6111;
const SPECIAL = /^([+-]?)(nan|inf|infinity)$/i;
const NUMBER = /^([+-]?)(?:([0-9]+)(?:\.([0-9]*))?|\.([0-9]+))(?:[eE]([+-]?)([0-9]+))?$/;

/** Parses Decimal128 text; `undefined` when it is not decimal text or not exactly representable. */
export function parseDecimal(text: string): Decimal | undefined {
  const special = SPECIAL.exec(text);
  if (special !== null) {
    return (special[2] as string).toLowerCase() === "nan" ? { kind: "nan" } : { kind: "infinity", negative: special[1] === "-" };
  }
  const m = NUMBER.exec(text);
  if (m === null) return undefined;
  const negative = m[1] === "-";
  const fraction = m[3] ?? m[4] ?? "";
  // Exponent digits beyond 9 are clamped: any such exponent is out of range anyway.
  const expDigits = (m[6] ?? "0").replace(/^0+(?=.)/, "");
  const written = expDigits.length > 9 ? 1e9 : Number(expDigits);
  let exp = (m[5] === "-" ? -written : written) - fraction.length;
  let digits = ((m[2] ?? "") + fraction).replace(/^0+/, "");
  if (digits === "") return { kind: "finite", negative, digits: "", exp: 0 }; // zero: clamping is exact
  // Representability, as @ecson/bson checks it: only trailing zeros may be dropped or padded.
  let coefficient = digits;
  let e = exp;
  while (coefficient.length > MAX_DIGITS && coefficient.endsWith("0")) {
    coefficient = coefficient.slice(0, -1);
    e++;
  }
  if (coefficient.length > MAX_DIGITS) return undefined;
  if (e > EXP_MAX && coefficient.length + (e - EXP_MAX) > MAX_DIGITS) return undefined;
  if (e < EXP_MIN) {
    const drop = EXP_MIN - e;
    if (drop >= coefficient.length || !/^0*$/.test(coefficient.slice(coefficient.length - drop))) return undefined;
  }
  // By value: trailing zeros move into the exponent.
  const trimmed = digits.replace(/0+$/, "");
  exp += digits.length - trimmed.length;
  digits = trimmed;
  return { kind: "finite", negative, digits, exp };
}

// Order of the absolute values of two non-zero finite decimals.
function compareMagnitude(a: Decimal & { kind: "finite" }, b: Decimal & { kind: "finite" }): number {
  const adjustedA = a.exp + a.digits.length;
  const adjustedB = b.exp + b.digits.length;
  if (adjustedA !== adjustedB) return adjustedA < adjustedB ? -1 : 1;
  const length = Math.max(a.digits.length, b.digits.length);
  const x = a.digits.padEnd(length, "0");
  const y = b.digits.padEnd(length, "0");
  return x === y ? 0 : x < y ? -1 : 1;
}

// -2 for -Infinity, -1 negative, 0 zero, 1 positive, 2 Infinity (not called with NaN).
function rank(d: Decimal): number {
  if (d.kind === "infinity") return d.negative ? -2 : 2;
  if (d.kind === "nan" || d.digits === "") return 0;
  return d.negative ? -1 : 1;
}

/** Numeric order of two decimals (`1.0` equals `1.00`, `-0` equals `0`); `undefined` when either is NaN. */
export function compareDecimals(a: Decimal, b: Decimal): number | undefined {
  if (a.kind === "nan" || b.kind === "nan") return undefined;
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra < rb ? -1 : 1;
  if (a.kind !== "finite" || b.kind !== "finite" || ra === 0) return 0;
  const order = compareMagnitude(a, b);
  return ra < 0 ? -order : order;
}
