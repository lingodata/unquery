// Text collations (spec 1.3.2, D61): the three named collations every implementation knows, and the key
// transform that makes each one a comparison by code point of the transformed strings.
import { UnQueryError } from "./errors.ts";
import type { Operator } from "./model.ts";
import type { Path } from "./path.ts";

/** COLLATION_NAMED: the collations defined by the specification. */
export const NAMED_COLLATIONS = Object.freeze(["exact", "case-insensitive", "case-accent-insensitive"] as const);

export type NamedCollation = (typeof NAMED_COLLATIONS)[number];

/** COLLATION_RESOLVE: the collation of a condition that names none, on a field that declares none. */
export const DEFAULT_COLLATION: NamedCollation = "exact";

/** COLLATION_OPERATORS: the operators a collation applies to (the ones that compare or order strings). */
export const COLLATION_OPERATORS: ReadonlySet<Operator> = new Set<Operator>(["eq", "ne", "gt", "gte", "lt", "lte", "in", "nin", "like"]);

export const isNamedCollation = (name: unknown): name is NamedCollation => typeof name === "string" && (NAMED_COLLATIONS as readonly string[]).includes(name);

// Unicode full case folding folds the Cherokee letters to their uppercase forms, the only letters it does; the
// JavaScript case mappings give the lowercase ones, so they are mapped back after the mappings.
const CHEROKEE_SMALL_FIRST = 0xab70;
const CHEROKEE_SMALL_LAST = 0xabbf;
const CHEROKEE_SHIFT = 0x13a0 - 0xab70;
const CHEROKEE_LOW_SMALL_FIRST = 0x13f8;
const CHEROKEE_LOW_SMALL_LAST = 0x13fd;
const CHEROKEE_LOW_SHIFT = 8;
const CHEROKEE = /[\u{AB70}-\u{ABBF}\u{13F8}-\u{13FD}]/u;
const DOTLESS_I = "ı";

function foldCherokee(s: string): string {
  if (!CHEROKEE.test(s)) return s;
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0) as number;
    if (c >= CHEROKEE_SMALL_FIRST && c <= CHEROKEE_SMALL_LAST) out += String.fromCodePoint(c + CHEROKEE_SHIFT);
    else if (c >= CHEROKEE_LOW_SMALL_FIRST && c <= CHEROKEE_LOW_SMALL_LAST) out += String.fromCodePoint(c - CHEROKEE_LOW_SHIFT);
    else out += ch;
  }
  return out;
}

/**
 * COLLATION_NAMED, `case-insensitive`: NFC normalization, then Unicode full case folding (CaseFolding.txt, statuses C
 * and F: `ß` folds to `ss`, `İ` to `i̇`, `ς` to `σ`, the Cherokee small letters to the capitals). Nothing is trimmed and
 * no accent is removed. Built from the full case mappings of the runtime (`toLowerCase` then `toUpperCase` then
 * `toLowerCase`, which composes to the full folding), with the two places where that composition differs from
 * CaseFolding.txt put right: the dotless `ı`, which folds to itself (its uppercase is `I`), and the Cherokee letters.
 */
export function foldCase(s: string): string {
  const normalized = s.normalize("NFC");
  const folded = normalized.includes(DOTLESS_I)
    ? normalized
        .split(DOTLESS_I)
        .map((part) => part.toLowerCase().toUpperCase().toLowerCase())
        .join(DOTLESS_I)
    : normalized.toLowerCase().toUpperCase().toLowerCase();
  return foldCherokee(folded);
}

/** COLLATION_NAMED, the accent removal of `case-accent-insensitive`: NFD, every nonspacing mark (`Mn`) removed, NFC. */
export function stripMarks(s: string): string {
  return s.normalize("NFD").replace(/\p{Mn}/gu, "").normalize("NFC");
}

/** The key transform of a named collation; `undefined` for a name the implementation does not know (a native one). */
export function collationKey(name: string): ((s: string) => string) | undefined {
  switch (name) {
    case "exact":
      return (s) => s;
    case "case-insensitive":
      return foldCase;
    case "case-accent-insensitive":
      return (s) => stripMarks(foldCase(s));
    default:
      return undefined;
  }
}

/** COLLATION_UNSUPPORTED_FAIL: the error of an implementation that cannot honour `name` exactly. */
export function unsupportedCollation(name: string, implementation: string, path?: Path): UnQueryError {
  return new UnQueryError("COLLATION_UNSUPPORTED_FAIL", "unsupported", `the collation "${name}" is not supported by ${implementation}`, path);
}
