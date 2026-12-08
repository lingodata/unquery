import { assertBuiltinDepth, assertSupported, checkCondition, CORE_OPERATORS, evaluate, forEachCondition, LIKE_ANY, LIKE_ONE, likeTokens, UnQueryError } from "@unquery/core";
import type { Condition, Filter, Operator, Path } from "@unquery/core";
import { encodeOperand, type MongoOptions } from "./ejson.ts";

/** MongoDB filter document in canonical Extended JSON v2 (plain JSON, D25). */
export type MongoFilter = Record<string, unknown>;

/** D23: core operators plus the Array and Regex sets; Geospatial is unsupported (D24). */
export const supportedOperators: ReadonlySet<Operator> = new Set<Operator>([...CORE_OPERATORS, "all", "size", "elemMatch", "regex"]);

const NAME = "the MongoDB translator";

function pathError(code: string, message: string, path: Path): UnQueryError {
  return new UnQueryError(code, "translation", message, path);
}

function fieldName(path: Path): string {
  for (const segment of path) {
    // PATH_INDEX, D25: MongoDB writes an index as a numeric segment, which also names an object member
    // and is followed by array traversal, so `[n]` has no exact form.
    if (typeof segment === "number") throw pathError("PATH_INDEX", `index [${segment}] cannot be expressed exactly in MongoDB`, path);
    // Numeric segments are array positions in MongoDB; the model reads them as field names (PATH_NUMERIC_SEGMENT).
    if (/^[0-9]+$/.test(segment)) throw pathError("PATH_NUMERIC_SEGMENT", `numeric path segment "${segment}" is an array index in MongoDB`, path);
    if (segment.includes(".") || segment.startsWith("$")) {
      throw pathError("PATH_DOT_NOTATION", `path segment "${segment}" cannot be expressed in MongoDB dot notation`, path);
    }
  }
  return path.join(".");
}

function operand(c: Condition, options: MongoOptions | undefined, value: unknown = c.operand): unknown {
  try {
    return encodeOperand(value, options);
  } catch (error) {
    if (error instanceof UnQueryError && error.path === undefined) {
      throw new UnQueryError(error.code, error.category, error.message, c.path);
    }
    throw error;
  }
}

// D13, LIKE_ESCAPE: `%` is any sequence, `_` one code point, `\%`, `\_` and `\\` literals; whole
// string, case-sensitive. Assumes MongoDB's PCRE2 runs in UTF mode, so `.` matches one code point.
// `\A ... \z` anchors strictly (PCRE `$` also matches before a final newline); option `s` lets
// `.` match line breaks.
function likePattern(pattern: string): string {
  let out = "\\A";
  for (const token of likeTokens(pattern) as number[]) {
    if (token === LIKE_ANY) out += ".*";
    else if (token === LIKE_ONE) out += ".";
    else if (token === 0) out += "\\x00"; // BSON regex patterns cannot hold NUL
    else {
      const ch = String.fromCodePoint(token);
      out += "\\^$.|?*+()[]{}".includes(ch) ? `\\${ch}` : ch;
    }
  }
  return `${out}\\z`;
}

// REGEX_DIALECT, REGEX_PROVIDER_PASSTHROUGH, D39: the pattern goes to MongoDB unchanged (PCRE2). Flags
// i, m and s have the same option; d and g do not change whether a string matches (REGEX_FLAGS). y
// anchors the match at the start of the string, and MongoDB has no option for it; u and v cannot be
// expressed either (REGEX_UNSUPPORTED_FAIL).
const REGEX_OPTIONS: Readonly<Record<string, string>> = { i: "i", m: "m", s: "s", d: "", g: "" };

function regexOperand(c: Condition): unknown {
  const source = c.operand instanceof RegExp ? c.operand.source : (c.operand as string);
  const flags = c.operand instanceof RegExp ? c.operand.flags : "";
  let options = "";
  for (const flag of flags) {
    const option = REGEX_OPTIONS[flag];
    if (option === undefined) throw new UnQueryError("REGEX_UNSUPPORTED_FAIL", "translation", `the regex flag "${flag}" has no MongoDB option`, c.path);
    options += option;
  }
  if (source.includes("\0")) throw new UnQueryError("REGEX_UNSUPPORTED_FAIL", "translation", "a BSON regular expression cannot hold U+0000", c.path);
  return { $regularExpression: { pattern: source, options: [...options].sort().join("") } };
}

const VALUE_FORM_OPS: Readonly<Partial<Record<Operator, string>>> = { eq: "$eq", gt: "$gt", gte: "$gte", lt: "$lt", lte: "$lte", in: "$in", like: "$regex" };

function elemMatchError(message: string, path: Path): UnQueryError {
  return new UnQueryError("ELEM_MATCH", "translation", message, path);
}

// ELEM_MATCH, D25, D37: value form (conditions on the element itself, combined by `and`) and
// document form (a filter). Anything else has no exact `$elemMatch` form.
function elemMatchFilter(field: string, c: Condition, options: MongoOptions | undefined): MongoFilter {
  const inner = c.operand as Filter;
  const conditions: Condition[] = [];
  forEachCondition(inner, (x) => conditions.push(x));
  const valueForm = conditions.length > 0 && conditions.every((x) => x.path.length === 0);
  if (valueForm) {
    const parts = inner.type === "and" ? inner.filters : [inner];
    const ops: [string, unknown][] = [];
    for (const part of parts) {
      const op = part.type === "condition" ? VALUE_FORM_OPS[part.op] : undefined;
      if (part.type !== "condition" || op === undefined || ops.some(([o]) => o === op) || (part.op === "in" && (part.operand as unknown[]).includes(null))) {
        throw elemMatchError("only eq, gt, gte, lt, lte, in (without null) and like, each once and combined by and, apply to the element itself in MongoDB", c.path);
      }
      ops.push([op, part.op === "like" ? { $regularExpression: { pattern: likePattern(part.operand as string), options: "s" } } : operand(part, options)]);
    }
    // PATH_ARRAY_VALUE: an element that is an array matches a condition by itself or by one of its
    // elements, each condition on its own. MongoDB's value form never looks inside an element
    // (verified on MongoDB 8), so a second branch requires, with $all, one inner element per condition.
    // With several conditions, a whole-array operand could match the element itself for one condition
    // and an inner element for another, which neither branch expresses.
    const arrayOperand = parts.some((p) => {
      const x = (p as Condition).operand;
      return Array.isArray(x) && ((p as Condition).op === "eq" ? true : x.some(Array.isArray));
    });
    if (ops.length > 1 && arrayOperand) throw elemMatchError("several conditions with an array operand have no exact form in MongoDB", c.path);
    return {
      $or: [
        { [field]: { $elemMatch: Object.fromEntries(ops) } },
        { [field]: { $elemMatch: { $all: ops.map(([op, value]) => ({ $elemMatch: { [op]: value } })) } } },
      ],
    };
  }
  if (conditions.length === 0 || conditions.some((x) => x.path.length === 0)) {
    throw elemMatchError("an elemMatch operand must hold conditions on the element itself or on its fields, not both, and not none", c.path);
  }
  // MongoDB's document form skips elements that are not documents; the model applies the filter to
  // them with every field missing. Exact only when the filter does not match a document without fields.
  if (evaluate(inner, {}, { ecson: options?.ecson })) throw elemMatchError("the elemMatch filter matches an element without fields, which MongoDB skips", c.path);
  return { [field]: { $elemMatch: translate(inner, options) } };
}

// NULL_UNDEFINED_OPERAND, S35: `eq undefined` matches when the field is missing in at least one element
// of the arrays the path crosses. On a one-segment path that is `$exists: false`; on a longer path
// MongoDB's `$exists: false` asks that no element has the field, so it fails (PROVIDER_EXACT_OR_FAIL).
function missingFilter(field: string, c: Condition): MongoFilter {
  if (c.path.length > 1) {
    throw new UnQueryError("NULL_UNDEFINED_OPERAND", "translation", "an undefined operand on a multi-segment path cannot be expressed exactly in MongoDB", c.path);
  }
  return { [field]: { $exists: false } };
}

function translateCondition(c: Condition, options: MongoOptions | undefined): MongoFilter {
  const field = fieldName(c.path);
  const list = c.op === "in" || c.op === "nin" ? (c.operand as unknown[]) : [];
  if (c.operand === undefined && (c.op === "eq" || c.op === "ne")) {
    const missing = missingFilter(field, c);
    return c.op === "eq" ? missing : { $nor: [missing] }; // NULL_NE
  }
  if (list.includes(undefined)) {
    // OPS_CORE: in is the or of eq over its list; nin is its complement (NULL_NE).
    const rest = list.filter((v) => v !== undefined);
    const missing = missingFilter(field, c);
    const any = rest.length === 0 ? missing : { $or: [missing, translateCondition({ ...c, op: "in", operand: rest }, options)] };
    return c.op === "in" ? any : { $nor: [any] };
  }
  switch (c.op) {
    case "eq":
      return { [field]: c.operand === null ? null : { $eq: operand(c, options) } }; // NULL_EQ: native null matches null and missing
    case "ne":
    case "gt":
    case "gte":
    case "lt":
    case "lte":
    case "in":
    case "nin":
      return { [field]: { [`$${c.op}`]: operand(c, options) } };
    case "size":
      // D25: $size on dotted paths is unverified against array traversal; fail rather than approximate.
      if (c.path.length > 1) throw pathError("PATH_ARRAYS", "size on a multi-segment path cannot be expressed exactly in MongoDB", c.path);
      return { [field]: { $size: operand(c, options) } };
    case "exists":
      return { [field]: { $exists: c.operand } };
    case "like":
      return { [field]: { $regex: { $regularExpression: { pattern: likePattern(c.operand as string), options: "s" } } } };
    case "elemMatch":
      return elemMatchFilter(field, c, options);
    case "regex":
      return { [field]: { $regex: regexOperand(c) } };
    case "all": // ARRAY_SET_ARRAYS_ONLY: only arrays match
      // D25: $all is an $and of per-value $elemMatch over every candidate array reached through intermediate arrays, not one candidate.
      if (c.path.length > 1) throw pathError("PATH_ARRAYS", "all on a multi-segment path cannot be expressed exactly in MongoDB", c.path);
      return { [field]: { $all: (c.operand as unknown[]).map((v) => ({ $elemMatch: { $eq: operand(c, options, v) } })) } };
    default:
      throw new UnQueryError("OPS_UNSUPPORTED_FAIL", "unsupported", `operator "${c.op}" is not supported by ${NAME}`, c.path);
  }
}

// `$or: []` is invalid in MongoDB: or([]) matches nothing, written as nor of match-all (D25).
const MATCH_NOTHING: MongoFilter = { $nor: [{}] };

function translate(filter: Filter, options: MongoOptions | undefined): MongoFilter {
  switch (filter.type) {
    case "condition":
      return translateCondition(filter, options);
    case "not":
      return { $nor: [translate(filter.filter, options)] };
    case "and":
      return filter.filters.length === 0 ? {} : { $and: filter.filters.map((f) => translate(f, options)) };
    case "or":
      return filter.filters.length === 0 ? { ...MATCH_NOTHING } : { $or: filter.filters.map((f) => translate(f, options)) };
    case "nor":
      return filter.filters.length === 0 ? {} : { $nor: filter.filters.map((f) => translate(f, options)) };
    default:
      throw new TypeError(`unknown filter node type "${String((filter as { type?: unknown }).type)}"`);
  }
}

/**
 * Translates a filter into a MongoDB filter document in canonical Extended JSON v2 (D24, D25). `options`
 * (D51): the codec the operands were decoded with and the provider's native forms of values without a
 * BSON equivalent; see {@link MongoOptions}.
 */
export function toMongoFilter(filter: Filter, options?: MongoOptions): MongoFilter {
  assertBuiltinDepth(filter); // M2: iterative, before the recursive walks below
  assertSupported(filter, supportedOperators, NAME);
  forEachCondition(filter, (c) => checkCondition(c, options?.ecson)); // hand-built nodes bypass condition()
  return translate(filter, options);
}
