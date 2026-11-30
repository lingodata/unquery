// Order keys for ECSON opaque Temporal strings (D30): numeric fields, never string order.

const YEAR = "([+-][0-9]{6}|[0-9]{4})";
const FRACTION = "(?:\\.([0-9]{1,9}))?";
const PATTERNS: Readonly<Record<string, RegExp>> = {
  Instant: new RegExp(`^${YEAR}-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})${FRACTION}Z$`),
  PlainDateTime: new RegExp(`^${YEAR}-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})${FRACTION}$`),
  PlainDate: new RegExp(`^${YEAR}-([0-9]{2})-([0-9]{2})$`),
  PlainTime: new RegExp(`^([0-9]{2}):([0-9]{2}):([0-9]{2})${FRACTION}$`),
  PlainYearMonth: new RegExp(`^${YEAR}-([0-9]{2})$`),
};

/**
 * Parsed numeric fields of an opaque Temporal string, most significant first (signed expanded
 * year, month, ..., second, nanosecond), or `undefined` when the kind is not ordered (D12) or
 * the string carries an annotation such as `[u-ca=hebrew]` (D30).
 */
export function temporalOrderKey(kind: string, text: string): number[] | undefined {
  if (kind === "ZonedDateTime") return zonedInstantKey(text);
  const pattern = PATTERNS[kind];
  const match = pattern?.exec(text);
  if (match === null || match === undefined) return undefined;
  const hasTime = kind !== "PlainDate" && kind !== "PlainYearMonth";
  const key: number[] = [];
  for (let i = 1; i < match.length; i++) {
    const part = match[i];
    // The last group of a kind with a time is the optional fraction: absent is zero, else nanoseconds.
    const fraction = hasTime && i === match.length - 1;
    key.push(part === undefined ? 0 : Number(fraction ? part.padEnd(9, "0") : part));
  }
  return key;
}

/** Lexicographic comparison of two keys of the same kind: -1, 0 or 1. */
export function compareTemporalKeys(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as number;
    const y = b[i] as number;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

// S29: ZonedDateTime text: date, time, offset, then the time zone and an optional calendar annotation.
const ZONED = new RegExp(`^${YEAR}-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})${FRACTION}([+-])([0-9]{2}):([0-9]{2})\\[`);

// Days from 1970-01-01 to a proleptic Gregorian date (Howard Hinnant's days_from_civil).
function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** S29: the instant of a ZonedDateTime text as [epoch seconds, nanoseconds]; `undefined` when malformed. */
export function zonedInstantKey(text: string): number[] | undefined {
  const m = ZONED.exec(text);
  if (m === null) return undefined;
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number) as number[];
  const nanos = m[7] === undefined ? 0 : Number(m[7].padEnd(9, "0"));
  const offset = (m[8] === "-" ? -1 : 1) * (Number(m[9]) * 60 + Number(m[10]));
  const seconds = daysFromCivil(year as number, month as number, day as number) * 86400 + (hour as number) * 3600 + (minute as number) * 60 + (second as number) - offset * 60;
  return [seconds, nanos];
}

const DURATION = /^([+-])?P(?:([0-9]+)Y)?(?:([0-9]+)M)?(?:([0-9]+)W)?(?:([0-9]+)D)?(?:T(?:([0-9]+)H)?(?:([0-9]+)M)?(?:([0-9]+)(?:\.([0-9]{1,9}))?S)?)?$/;

/**
 * S29: the length of a Duration text in nanoseconds, days counted as 24 hours (as
 * `Temporal.Duration.compare` without `relativeTo`); `undefined` when it has years, months or weeks,
 * which have no fixed length, or is malformed.
 */
export function durationOrderKey(text: string): bigint | undefined {
  const m = DURATION.exec(text);
  if (m === null) return undefined;
  if ([m[2], m[3], m[4]].some((part) => part !== undefined && /[1-9]/.test(part))) return undefined;
  const part = (i: number): bigint => BigInt(m[i] ?? "0");
  const fraction = BigInt((m[9] ?? "").padEnd(9, "0"));
  const total = ((part(5) * 24n + part(6)) * 60n + part(7)) * 60n * 1_000_000_000n + part(8) * 1_000_000_000n + fraction;
  return m[1] === "-" ? -total : total;
}
