// In-memory evaluator: the oracle for conformance vectors and translators (D10, D11, D13, D14, D15).
import type { Codec } from "@ecson/core";
import type { Path, PathElement } from "./path.ts";
import { collationKey, DEFAULT_COLLATION, unsupportedCollation } from "./collation.ts";
import { LIKE_ANY, LIKE_ONE, likeTokens } from "./like.ts";
import { assertSupported, checkCondition, CORE_OPERATORS, OPERATOR_SETS, type Condition, type Filter, type Operator } from "./model.ts";
import { extensionView } from "./operand.ts";
import { assertBuiltinDepth, assertRegexComplexity } from "./options.ts";
import { compareValues, isPlainObject, MISSING, valuesEqual, type ValueView } from "./values.ts";

export { MISSING } from "./values.ts";

/** D15: Core + Array + Regex; the Geospatial set is not implemented. */
export const evaluatorOperators: ReadonlySet<Operator> = new Set<Operator>([...CORE_OPERATORS, ...OPERATOR_SETS.Array, ...OPERATOR_SETS.Regex]);

// NULL_UNDEFINED: a field whose value is `undefined` is missing.
const present = (value: unknown): unknown => (value === undefined ? MISSING : value);

// NULL_UNDEFINED_ELEMENT: an `undefined` element of an array of the document is `null`.
const asElement = (value: unknown): unknown => (value === undefined ? null : value);

// `unwrap`: whether an array reached here may be unwrapped. PATH_ARRAYS: a segment without an index
// unwraps one level; after an index the element is used as it is (S27).
function resolve(value: unknown, path: Path, index: number, out: unknown[], unwrap: boolean): void {
  if (index === path.length) {
    out.push(present(value));
    return;
  }
  const element = path[index] as PathElement;
  if (typeof element === "number") {
    // PATH_INDEX: the element at that position of an array; anything else is missing.
    if (Array.isArray(value) && element < value.length) resolve(asElement(value[element]), path, index + 1, out, false);
    else out.push(MISSING);
    return;
  }
  if (isPlainObject(value)) {
    // Own keys only: "constructor", "__proto__" and numeric names are ordinary fields (D10, PATH_NUMERIC_SEGMENT).
    if (Object.hasOwn(value, element)) resolve(present(value[element]), path, index + 1, out, true);
    else out.push(MISSING);
    return;
  }
  if (unwrap && Array.isArray(value)) {
    // PATH_ARRAYS, D10: unwrap one level; non-object elements (nested arrays too) are MISSING;
    // an empty array yields no candidates (PATH_ARRAY_EMPTY).
    for (const item of value) {
      if (isPlainObject(item)) resolve(item, path, index, out, false);
      else out.push(MISSING);
    }
    return;
  }
  out.push(MISSING);
}

/**
 * Values reached by `path` in `doc` (D10, D36); `MISSING` marks absence; an empty array yields no
 * candidates. `element`: `doc` is an element of an array, under elemMatch (D37), and an element that
 * is itself an array has no fields (it is not unwrapped).
 */
export function candidates(doc: unknown, path: Path, element = false): unknown[] {
  const out: unknown[] = [];
  resolve(doc, path, 0, out, !element);
  return out;
}

type Matcher = (doc: unknown) => boolean;
type Predicate = (value: unknown) => boolean;

// D11, PATH_ARRAY_VALUE: a candidate matches if its whole value matches or, for an array, one element (one level) does.
// MISSING never matches here; the null cases are handled by `eqNullMatches` (NULL_RANGE for ranges).
function candidateMatches(value: unknown, predicate: Predicate): boolean {
  if (value === MISSING) return false;
  if (predicate(value)) return true;
  return Array.isArray(value) && value.some((e) => predicate(asElement(e)));
}

// NULL_EQ, PATH_ARRAY_EMPTY, D11: no candidates (path through an empty array), a MISSING candidate, a null
// candidate or an array candidate holding null or undefined (NULL_UNDEFINED; plain JSON writes it as null).
function eqNullMatches(list: readonly unknown[]): boolean {
  return list.length === 0 || list.some((v) => v === MISSING || candidateMatches(v, (x) => x === null || x === undefined));
}

// NULL_UNDEFINED_OPERAND, S30, S35: a field is `undefined` exactly when it is missing, so `eq undefined`
// matches like `eq null` without the null values (PATH_ARRAYS): no candidate (empty array) or a MISSING
// candidate; never `null` nor an array holding `undefined`.
function eqUndefinedMatches(list: readonly unknown[]): boolean {
  return list.length === 0 || list.some((v) => v === MISSING);
}

// OPS_CORE, D11: `in` is the disjunction of `eq` over its list, so `in [null]` follows NULL_EQ.
function inMatches(list: readonly unknown[], operand: readonly unknown[], view: ValueView | undefined): boolean {
  if (operand.some((v) => v === null) && eqNullMatches(list)) return true;
  if (operand.some((v) => v === undefined) && eqUndefinedMatches(list)) return true;
  return list.some((c) => candidateMatches(c, (x) => operand.some((v) => valuesEqual(x, v, view))));
}

// D13: `%` any sequence, `_` one code point, `\` escapes (LIKE_ESCAPE, tokens from likeTokens);
// whole string; case-sensitive. No regular expression, so no catastrophic backtracking: greedy
// two-pointer scan that, on a mismatch, resumes after the last `%`; O(text * pattern) worst case.
function likeMatches(text: readonly number[], pattern: readonly number[]): boolean {
  let t = 0;
  let p = 0;
  let star = -1;
  let mark = 0;
  while (t < text.length) {
    const c = pattern[p];
    if (c === LIKE_ANY) {
      star = p++;
      mark = t;
    } else if (p < pattern.length && (c === LIKE_ONE || c === text[t])) {
      p++;
      t++;
    } else if (star >= 0) {
      p = star + 1;
      t = ++mark;
    } else {
      return false;
    }
  }
  while (pattern[p] === LIKE_ANY) p++;
  return p === pattern.length;
}

const codePoints = (s: string): number[] => Array.from(s, (c) => c.codePointAt(0) as number);

// COLLATION_NAMED on `like` (D61): the literal characters of the pattern go through the collation's key transform,
// run by run, so a folding that changes the length (`ß` to `ss`) is the same on both sides; `%`, `_` and the
// escaped characters are tokens, outside the transform. The run is built and copied with loops, not spread into
// a call: a pattern of a few hundred thousand code points would exceed the engine's argument limit (RangeError).
function collateTokens(tokens: readonly number[], key: (s: string) => string): number[] {
  const out: number[] = [];
  let run = "";
  const flush = (): void => {
    if (run.length === 0) return;
    for (const c of key(run)) out.push(c.codePointAt(0) as number);
    run = "";
  };
  for (const token of tokens) {
    if (token === LIKE_ANY || token === LIKE_ONE) {
      flush();
      out.push(token);
    } else run += String.fromCodePoint(token);
  }
  flush();
  return out;
}

// D14, REGEX_FLAGS: string operands compile without flags; a RegExp keeps its flags minus d and g. With
// y, the match starts at the beginning of the string: `lastIndex` goes back to 0 before each test.
function toRegExp(operand: unknown): (text: string) => boolean {
  if (!(operand instanceof RegExp)) {
    const re = new RegExp(operand as string);
    return (text) => re.test(text);
  }
  const re = new RegExp(operand.source, operand.flags.replace(/[dg]/g, ""));
  return (text) => {
    re.lastIndex = 0;
    return re.test(text);
  };
}

// `element`: the condition is part of an elemMatch operand (D37), already validated, and the document
// is an array element.
// D47, D49: the caller's codec (absent: the default model) and the view that reads its extension values
// (document and operand) as core values.
interface Extensions {
  codec: Codec | undefined;
  view: ValueView;
  /** COLLATION_RESOLVE: the declared collation of a field, by its path (`MatchOptions.collation`). */
  collationOf: ((path: Path) => string | undefined) | undefined;
}

const NAME = "the in-memory evaluator";

// COLLATION_RESOLVE, D61: the condition's collation, else the field's declared one (never inside an elemMatch
// operand, where the path is relative), else exact. COLLATION_UNSUPPORTED_FAIL: only the named collations are known.
function collationView(c: Condition, element: boolean, ext: Extensions): ValueView {
  const name = c.collation ?? (element ? undefined : ext.collationOf?.(c.path)) ?? DEFAULT_COLLATION;
  const key = collationKey(name);
  if (key === undefined) throw unsupportedCollation(name, NAME, c.path);
  if (name === DEFAULT_COLLATION) return ext.view;
  const base = ext.view;
  return (value) => {
    const seen = base(value);
    return typeof seen === "string" ? key(seen) : seen;
  };
}

function compileCondition(c: Condition, element: boolean, ext: Extensions): Matcher {
  if (!element) checkCondition(c, ext.codec);
  const { path, op, operand } = c;
  const view = collationView(c, element, ext);
  const on = (test: (list: unknown[]) => boolean): Matcher => (doc) => test(candidates(doc, path, element));
  const any = (predicate: Predicate): Matcher => on((list) => list.some((v) => candidateMatches(v, predicate)));
  // NULL_RANGE, NO_COERCION: values of another type (null included) are not comparable and never match.
  const range = (accept: (order: number) => boolean): Matcher =>
    any((x) => {
      const order = compareValues(x, operand, view);
      return order !== undefined && accept(order);
    });
  switch (op) {
    case "eq":
      if (operand === null) return on(eqNullMatches);
      return operand === undefined ? on(eqUndefinedMatches) : any((x) => valuesEqual(x, operand, view));
    case "ne": {
      // NULL_NE, D11: exact complement of eq.
      const eq = compileCondition({ ...c, op: "eq" }, element, ext);
      return (doc) => !eq(doc);
    }
    case "in":
      return on((list) => inMatches(list, operand as unknown[], view));
    case "nin":
      return on((list) => !inMatches(list, operand as unknown[], view));
    case "gt":
      return range((r) => r > 0);
    case "gte":
      return range((r) => r >= 0);
    case "lt":
      return range((r) => r < 0);
    case "lte":
      return range((r) => r <= 0);
    case "exists":
      // NULL_EXISTS, D11: present means some candidate is not MISSING (null counts as present).
      return operand === true ? on((list) => list.some((v) => v !== MISSING)) : on((list) => !list.some((v) => v !== MISSING));
    case "like": {
      const pattern = collateTokens(likeTokens(operand as string) as number[], (s) => view(s) as string);
      return any((x) => typeof x === "string" && likeMatches(codePoints(view(x) as string), pattern));
    }
    case "regex": {
      const test = toRegExp(operand);
      return any((x) => typeof x === "string" && test(x));
    }
    case "all": {
      // ARRAY_SET_ARRAYS_ONLY: only an array candidate, by its own elements (no nested arrays).
      const values = operand as unknown[];
      return on((list) => list.some((v) => Array.isArray(v) && values.every((w) => v.some((e) => valuesEqual(asElement(e), w, view)))));
    }
    case "size":
      // ARRAY_SET_ARRAYS_ONLY: counts the candidate array itself; nested arrays are not counted.
      return on((list) => list.some((v) => Array.isArray(v) && v.length === operand));
    case "elemMatch": {
      // ELEM_MATCH, ARRAY_SET_ARRAYS_ONLY, D37: an array candidate with one element that matches the
      // whole operand, with the element as the document (an empty path is the element itself).
      const inner = compile(operand as Filter, true, ext);
      return on((list) => list.some((v) => Array.isArray(v) && v.some((e) => inner(asElement(e)))));
    }
    default:
      // Unreachable after assertSupported; kept so a gap never silently matches (OPS_UNSUPPORTED_FAIL).
      throw new TypeError(`operator "${op}" has no evaluator`);
  }
}

function compile(filter: Filter, element: boolean, ext: Extensions): Matcher {
  const sub = (f: Filter): Matcher => compile(f, element, ext);
  switch (filter.type) {
    case "condition":
      return compileCondition(filter, element, ext);
    case "not": {
      const inner = sub(filter.filter);
      return (doc) => !inner(doc);
    }
    case "and": {
      const parts = filter.filters.map(sub);
      return (doc) => parts.every((m) => m(doc));
    }
    case "or": {
      const parts = filter.filters.map(sub);
      return (doc) => parts.some((m) => m(doc));
    }
    case "nor": {
      const parts = filter.filters.map(sub);
      return (doc) => !parts.some((m) => m(doc));
    }
    default:
      throw new TypeError(`unknown filter node type "${String((filter as { type?: unknown }).type)}"`);
  }
}

export interface MatchOptions {
  /**
   * Codec for ECSON extension types (D47), usually the one given to the parser (`ParseOptions.ecson`):
   * operands and document values of its types are compared as their ECSON trees read with the core
   * type set only. Without it, the default `@ecson/core` codec applies (References and Error, D49).
   */
  ecson?: Codec;
  /**
   * COLLATION_RESOLVE (D61): the declared collation of the field at `path` (the CRUD Schema's `collation`), for the
   * conditions that name none; `undefined` means `exact`. Not asked for the conditions inside an `elemMatch` operand,
   * whose paths are relative to the element. A name other than the three named collations fails
   * (COLLATION_UNSUPPORTED_FAIL): the evaluator honours no native collation.
   */
  collation?: (path: Path) => string | undefined;
  /**
   * D65: the largest complexity of a `regex` operand (`regexComplexity`); default `DEFAULT_MAX_REGEX_COMPLEXITY` (2),
   * `Infinity` turns the check off. Checked before any pattern is compiled; above it, `SEC_LIMITS_FAIL`.
   */
  maxRegexComplexity?: number;
}

/** Compiles `filter` once (support check, like/regex compilation) into a document predicate. */
export function createMatcher(filter: Filter, options?: MatchOptions): (doc: unknown) => boolean {
  assertBuiltinDepth(filter); // M2: iterative, before the recursive walks below
  assertSupported(filter, evaluatorOperators, "the in-memory evaluator");
  assertRegexComplexity(filter, options?.maxRegexComplexity); // D65: before any RegExp is built
  const codec = options?.ecson;
  return compile(filter, false, { codec, view: extensionView(codec), collationOf: options?.collation });
}

/** Evaluates `filter` against one document. */
export function evaluate(filter: Filter, doc: unknown, options?: MatchOptions): boolean {
  return createMatcher(filter, options)(doc);
}
