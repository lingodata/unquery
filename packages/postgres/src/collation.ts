// Text collations in the PostgreSQL translator (COLLATION_NAMED, COLLATION_NATIVE, COLLATION_UNSUPPORTED_FAIL; D62).
// A collation is a pair of SQL wrappers: `left` for the stored text, `right` for the operand (a bound parameter),
// so that `left(x) <op> right($1)` compares what the evaluator compares.
import { DEFAULT_COLLATION, unsupportedCollation } from "@unquery/core";
import type { Path } from "@unquery/core";
import { MN_CLASS } from "./marks.ts";
import { quoteIdentifier } from "./sql-builder.ts";

/** Where a collation binds its parameters: `ParamList`, or any sink with the same `add` (a caller's own). */
export interface ParamSink {
  add(value: unknown, cast: string): string;
}

export interface TextKey {
  readonly name: string;
  /** The stored text, in the collation. */
  left(expression: string): string;
  /** The operand (a bound parameter cast to text), in the collation. */
  right(expression: string): string;
  /** Equality is a comparison of transformed texts: `=` on jsonb values is not enough (named collations). */
  readonly transformed: boolean;
}

export const NAME = "the PostgreSQL translator";

/** COLLATION_NATIVE: `postgres:<collation>` is the PostgreSQL collation of that name, applied with `COLLATE`. */
const NATIVE_PREFIX = "postgres:";

/** ICU root collation: `casefold` under it is the full case folding of ICU, the one of `case-insensitive`. */
const ICU = '"und-x-icu"';

// `case-insensitive`: NFC, then ICU full case folding (`casefold`, PostgreSQL 18), compared by code point ("C").
const foldCase = (x: string): string => `casefold(normalize(${x}, NFC) COLLATE ${ICU}) COLLATE "C"`;

// `case-accent-insensitive`: the folded text in NFD, every nonspacing mark removed, back in NFC.
const stripMarks = (x: string, marks: string): string => `normalize(regexp_replace(normalize(casefold(normalize(${x}, NFC) COLLATE ${ICU}), NFD), ${marks}, '', 'g'), NFC) COLLATE "C"`;

/**
 * The SQL wrappers of a collation name (the condition's, else the field's declared one, else exact). `exact` compares
 * the text under "C" (code point order, ORDER_STRINGS) and binds the operand as it is, as before collations existed.
 * The two named collations transform both sides (D62). A native name applies its collation with `COLLATE`; any other
 * name fails (COLLATION_UNSUPPORTED_FAIL).
 */
export function textKey(name: string | undefined, path: Path, params: ParamSink): TextKey {
  const collation = name ?? DEFAULT_COLLATION;
  switch (collation) {
    case "exact":
      return { name: collation, left: (x) => `${x} COLLATE "C"`, right: (x) => x, transformed: false };
    case "case-insensitive":
      return { name: collation, left: foldCase, right: foldCase, transformed: true };
    case "case-accent-insensitive": {
      // The class is bound once per condition, as a parameter: no escape of the SQL text decides its meaning.
      let marks: string | undefined;
      const bound = (): string => (marks ??= params.add(MN_CLASS, "text"));
      return { name: collation, left: (x) => stripMarks(x, bound()), right: (x) => stripMarks(x, bound()), transformed: true };
    }
    default: {
      if (collation.startsWith(NATIVE_PREFIX) && collation.length > NATIVE_PREFIX.length) {
        const identifier = quoteIdentifier(collation.slice(NATIVE_PREFIX.length));
        return { name: collation, left: (x) => `${x} COLLATE ${identifier}`, right: (x) => x, transformed: false };
      }
      throw unsupportedCollation(collation, NAME, path);
    }
  }
}
