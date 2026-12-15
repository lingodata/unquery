// Text collations in the MongoDB translator (COLLATION_NAMED, COLLATION_NATIVE, COLLATION_UNSUPPORTED_FAIL; D63).
// MongoDB applies one collation per query, as an option beside the filter document, so the translator resolves the
// collation of every text condition and returns the one option they share, or fails.
import { COLLATION_OPERATORS, DEFAULT_COLLATION, forEachCondition, unsupportedCollation } from "@unquery/core";
import type { Filter, Path } from "@unquery/core";

export const NAME = "the MongoDB translator";

/** A MongoDB collation document (the query option). */
export interface MongoCollation {
  readonly locale: string;
  readonly strength?: number;
}

/** `exact`: the binary comparison of MongoDB, whatever the collection's default collation. */
export const SIMPLE: MongoCollation = Object.freeze({ locale: "simple" });

/**
 * COLLATION_NATIVE: `mongodb:<locale>` or `mongodb:<locale>/<strength>` is the MongoDB collation of that locale
 * (an ICU locale identifier as MongoDB accepts it) at that comparison strength (1 to 5, MongoDB's default 3 when
 * absent); `mongodb:simple` is `exact`.
 */
const NATIVE = /^mongodb:([A-Za-z0-9_@=-]+)(?:\/([1-5]))?$/;

/** The collation option of one name: `exact` and `mongodb:simple` give `SIMPLE`; a native name its document; the named collations fail. */
export function collationOption(name: string, path?: Path): MongoCollation {
  if (name === DEFAULT_COLLATION) return SIMPLE;
  const match = NATIVE.exec(name);
  if (match === null) throw unsupportedCollation(name, NAME, path);
  const [, locale, strength] = match as unknown as [string, string, string | undefined];
  if (locale === "simple") return SIMPLE;
  return strength === undefined ? Object.freeze({ locale }) : Object.freeze({ locale, strength: Number(strength) });
}

const sameOption = (a: MongoCollation, b: MongoCollation): boolean => a.locale === b.locale && a.strength === b.strength;

// Whether a comparison with `operand` reads a string: a collation changes nothing otherwise.
function involvesText(operand: unknown, depth = 0): boolean {
  if (typeof operand === "string") return true;
  if (depth > 64 || typeof operand !== "object" || operand === null) return false;
  const values = Array.isArray(operand) ? operand : Object.getPrototypeOf(operand) === Object.prototype || Object.getPrototypeOf(operand) === null ? Object.values(operand) : [];
  return values.some((v) => involvesText(v, depth + 1));
}

/**
 * COLLATION_RESOLVE: the one collation option of a filter, from every condition that compares strings (its own
 * collation, else the declared one of its field, else `exact`); a condition whose operand holds no string (a number,
 * `null`, a list of numbers) takes no part. Two conditions that need different options fail
 * (COLLATION_UNSUPPORTED_FAIL): MongoDB runs a query under one collation.
 */
export function filterCollation(filter: Filter, declared: ((path: Path) => string | undefined) | undefined): MongoCollation {
  let chosen: { name: string; option: MongoCollation; path: Path } | undefined;
  const visit = (f: Filter, nested: boolean): void => {
    forEachCondition(f, (c) => {
      if (c.op === "elemMatch") {
        visit(c.operand as Filter, true);
        return;
      }
      if (!COLLATION_OPERATORS.has(c.op) || !involvesText(c.operand)) return;
      const name = c.collation ?? (nested ? undefined : declared?.(c.path)) ?? DEFAULT_COLLATION;
      const option = collationOption(name, c.path);
      if (chosen === undefined) chosen = { name, option, path: c.path };
      else if (!sameOption(chosen.option, option)) {
        throw unsupportedCollation(`${name}" beside "${chosen.name}`, `${NAME}: MongoDB runs a query under one collation`, c.path);
      }
    });
  };
  visit(filter, false);
  return chosen?.option ?? SIMPLE;
}
