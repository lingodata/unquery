import { assertBuiltinDepth, assertRegexComplexity, assertSupported, checkCondition, CORE_OPERATORS, evaluate, forEachCondition, LIKE_ANY, LIKE_ONE, likeTokens, UnQueryError } from "@unquery/core";
import type { Condition, Filter, Operator, Path } from "@unquery/core";
import { filterCollation, SIMPLE, type MongoCollation } from "./collation.ts";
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
// D67: consecutive `%` are one. With two or more `%`, every `%` but the last becomes an atomic group
// `(?>.*?S)` that takes the first place the following segment S matches: `%a%b%c` is
// `\A(?>.*?a)(?>.*?b).*c\z`. Taking the first place is enough, because a later place leaves less to
// match and never more (the segments have no `%`), so the set of matched strings is the same; and
// PCRE cannot go back into an atomic group, so the time is bounded by the length of the string times
// the length of the pattern instead of growing with the number of `%`. Without them, a long string
// can exhaust PCRE2's match limit, and MongoDB then reports no match: a wrong result, not only a slow
// one (measured on MongoDB 7.0 and 8.3). Atomic groups exist in every PCRE and PCRE2 version MongoDB
// has used.
function likePattern(pattern: string): string {
  const parts: string[][] = [[]]; // the segments between `%`, each a list of regex pieces
  let previousAny = false;
  for (const token of likeTokens(pattern) as number[]) {
    if (token === LIKE_ANY) {
      if (!previousAny) parts.push([]);
      previousAny = true;
      continue;
    }
    previousAny = false;
    const segment = parts[parts.length - 1]!;
    if (token === LIKE_ONE) segment.push(".");
    else if (token === 0) segment.push("\\x00"); // BSON regex patterns cannot hold NUL
    else {
      const ch = String.fromCodePoint(token);
      segment.push("\\^$.|?*+()[]{}".includes(ch) ? `\\${ch}` : ch);
    }
  }
  const segments = parts.map((part) => part.join(""));
  let out = `\\A${segments[0]}`;
  for (let i = 1; i < segments.length - 1; i++) out += `(?>.*?${segments[i]})`;
  if (segments.length > 1) out += `.*${segments[segments.length - 1]}`;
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

// D53 (S14, NO_COERCION): MongoDB compares int32, int64, double and Decimal128 as one numeric family, and its
// $regex also matches a stored BSON regular expression, where the model compares number, bigint and decimal
// apart and like and regex match strings only. So every condition on such an operand also restricts the
// stored value to the BSON types of the operand's model type: `encodeOperand` and `encodeValue` write a
// number as int or double, a bigint as long and a decimal as decimal. The restriction holds for the same
// value the operator compares, never for another element of the same array (see `typedAt`).
const NUMBER_TYPES = ["int", "double"];
const NUMERIC_TAGS: Readonly<Record<string, readonly string[]>> = {
  $numberInt: NUMBER_TYPES,
  $numberDouble: NUMBER_TYPES,
  $numberLong: ["long"],
  $numberDecimal: ["decimal"],
};
const NUMERIC_TYPES = ["int", "double", "long", "decimal"];
const STRING_TYPES = ["string"];
// Canonical Extended JSON v2 wrappers: values, never documents to walk into.
const EJSON_TAGS: ReadonlySet<string> = new Set([
  "$oid", "$symbol", "$numberInt", "$numberLong", "$numberDouble", "$numberDecimal", "$binary", "$code",
  "$timestamp", "$regularExpression", "$dbPointer", "$date", "$minKey", "$maxKey", "$undefined",
]);
// `typedAt` writes two branches per segment, so a path of n segments gives 2^n leaves (D53).
const MAX_TYPED_SEGMENTS = 6;

function isWrapper(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const first = Object.keys(value)[0];
  return first !== undefined && EJSON_TAGS.has(first);
}

/** The BSON types a scalar operand may match exactly, or `undefined` when MongoDB compares it by type already. */
function scalarTypes(value: unknown): readonly string[] | undefined {
  if (!isWrapper(value)) return undefined;
  return NUMERIC_TAGS[Object.keys(value)[0] as string];
}

/** A numeric value inside an array or object operand: its steps (indexes and member names) and its types. */
interface Leaf {
  readonly steps: readonly (string | number)[];
  readonly types: readonly string[];
}

function numericLeaves(value: unknown, steps: readonly (string | number)[] = [], out: Leaf[] = []): Leaf[] {
  const types = scalarTypes(value);
  if (types !== undefined) out.push({ steps, types });
  else if (Array.isArray(value)) value.forEach((v, i) => numericLeaves(v, [...steps, i], out));
  else if (typeof value === "object" && value !== null && !isWrapper(value)) {
    for (const [key, v] of Object.entries(value)) numericLeaves(v, [...steps, key], out); // DBRef `$id`, `{ $rel }` payloads
  }
  return out;
}

function exactError(message: string, path: Path): UnQueryError {
  return new UnQueryError("PROVIDER_EXACT_OR_FAIL", "translation", message, path);
}

/**
 * D53: `pred` (operators on one value, `$type` among them) holds for the value at `path` or, through arrays,
 * for one value it reaches (PATH_ARRAYS, PATH_ARRAY_VALUE). MongoDB applies each operator of a condition to
 * the candidates on its own, so `{ f: { $eq: 5n, $type: "long" } }` would match `f: [5, 7n]`. Here each
 * array is entered with `$elemMatch`, which applies every operator to the same element, and each non-array
 * value is read only after `$not: { $type: "array" }` says it is one value: per segment, an `$elemMatch`
 * branch and a non-array branch. Query operators only, so an index on the path still applies.
 */
function typedAt(prefix: string, path: readonly string[], pred: MongoFilter): MongoFilter {
  const [segment, ...rest] = path as [string, ...string[]];
  const field = prefix + segment;
  if (rest.length === 0) {
    return { $or: [{ [field]: { $elemMatch: pred } }, { [field]: { ...pred, $not: { $type: "array" } } }] };
  }
  // A document element: MongoDB's document form skips elements that are not documents, where the model
  // reads the rest of the path as missing (PATH_ARRAY_NESTED); missing never has a type, so both agree.
  return {
    $or: [{ [field]: { $elemMatch: typedAt("", rest, pred) } }, { $and: [{ [field]: { $not: { $type: "array" } } }, typedAt(`${field}.`, rest, pred)] }],
  };
}

function typedCondition(c: Condition, pred: MongoFilter): MongoFilter {
  if (c.path.length > MAX_TYPED_SEGMENTS) {
    throw exactError(`a typed comparison on a path of more than ${MAX_TYPED_SEGMENTS} segments is not translated (its exact form grows as 2^n)`, c.path);
  }
  return typedAt("", c.path as string[], pred);
}

// Aggregation expressions for operands that hold numbers inside an array or an object (a DBRef `$id`, a
// `{ $rel }` payload, `[1, 2]`): no query operator reaches a member or a position of the same value that
// `$eq` compares, so the plain condition (still served by an index) is followed by an `$expr` that walks the
// path as the model does and compares with the operand and, at each numeric position, the BSON type.
const exprField = (input: unknown, name: string): unknown => ({ $getField: { field: { $literal: name }, input } });
const isObjectExpr = (x: unknown): unknown => ({ $eq: [{ $type: x }, "object"] });

function exprAt(x: unknown, steps: readonly (string | number)[]): unknown {
  return steps.reduce<unknown>((input, step) => (typeof step === "number" ? { $arrayElemAt: [input, step] } : exprField(input, step)), x);
}

/** `c` equals `value` with the same BSON type at every numeric leaf (`$cond`: positions read only after equality). */
function typedEqExpr(c: unknown, value: unknown, leaves: readonly Leaf[]): unknown {
  return { $cond: [{ $eq: [c, { $literal: value }] }, { $and: leaves.map((leaf) => ({ $in: [{ $type: exprAt(c, leaf.steps) }, [...leaf.types]] })) }, false] };
}

/**
 * Whether `check` holds for a value reached by `path` from `input`: PATH_ARRAYS (an array before the end
 * is entered element by element), PATH_ARRAY_NESTED (elements that are not documents count as missing) and
 * PATH_ARRAY_VALUE (an array at the end matches by itself or by one of its elements).
 */
function pathExpr(input: unknown, path: readonly string[], check: (c: unknown) => unknown, depth = 0): unknown {
  const [segment, ...rest] = path as [string, ...string[]];
  const v = `$$v${depth}`;
  const c = `$$c${depth}`;
  const candidates = rest.length === 0 ? { $cond: [{ $isArray: v }, { $concatArrays: [[v], v] }, [v]] } : { $cond: [{ $isArray: v }, v, [v]] };
  const each = rest.length === 0 ? check(c) : { $cond: [isObjectExpr(c), pathExpr(c, rest, check, depth + 1), false] };
  return { $let: { vars: { [`v${depth}`]: exprField(input, segment) }, in: { $anyElementTrue: [{ $map: { input: candidates, as: `c${depth}`, in: each } }] } } };
}

/** Context of a condition: inside an `elemMatch` operand, where `$expr` cannot appear. */
interface Ctx {
  readonly options: MongoOptions | undefined;
  readonly nested: boolean;
}

/** Equality with an array or object operand holding numbers: the plain condition and the exact `$expr`. */
function structuredEq(field: string, c: Condition, value: unknown, leaves: readonly Leaf[], ctx: Ctx): MongoFilter {
  if (ctx.nested) throw exactError("an array or object operand holding numbers cannot be compared exactly inside elemMatch in MongoDB ($expr cannot appear there)", c.path);
  return { $and: [{ [field]: { $eq: value } }, { $expr: pathExpr("$$CURRENT", c.path as string[], (x) => typedEqExpr(x, value, leaves)) }] };
}

/** Equality with one encoded operand, exact for every type (D53). */
function eqFilter(field: string, c: Condition, value: unknown, ctx: Ctx): MongoFilter {
  const types = scalarTypes(value);
  if (types !== undefined) return typedCondition(c, { $eq: value, $type: [...types] });
  const leaves = numericLeaves(value);
  if (leaves.length > 0) return structuredEq(field, c, value, leaves, ctx);
  return { [field]: value === null ? null : { $eq: value } }; // NULL_EQ: native null matches null and missing
}

/** OPS_CORE: `in` is the `or` of `eq` over its list; values of one numeric family share one typed `$in`. */
function inFilter(field: string, c: Condition, values: readonly unknown[], ctx: Ctx): MongoFilter {
  const plain: unknown[] = [];
  const families = new Map<string, { types: readonly string[]; values: unknown[] }>();
  const branches: MongoFilter[] = [];
  for (const value of values) {
    const types = scalarTypes(value);
    if (types !== undefined) {
      const key = types.join();
      const family = families.get(key) ?? { types, values: [] };
      family.values.push(value);
      families.set(key, family);
      continue;
    }
    const leaves = numericLeaves(value);
    if (leaves.length > 0) branches.push(structuredEq(field, c, value, leaves, ctx));
    else plain.push(value);
  }
  const typed = [...families.values()].map((f) => typedCondition(c, { $in: f.values, $type: [...f.types] }));
  const all = [...(plain.length > 0 || (typed.length === 0 && branches.length === 0) ? [{ [field]: { $in: plain } }] : []), ...typed, ...branches];
  if (all.length === 1) return all[0] as MongoFilter;
  return { $or: all.flatMap((f) => (Object.keys(f).length === 1 && Array.isArray(f.$or) ? (f.$or as MongoFilter[]) : [f])) };
}

const VALUE_FORM_OPS: Readonly<Partial<Record<Operator, string>>> = { eq: "$eq", gt: "$gt", gte: "$gte", lt: "$lt", lte: "$lte", in: "$in", like: "$regex" };

function elemMatchError(message: string, path: Path): UnQueryError {
  return new UnQueryError("ELEM_MATCH", "translation", message, path);
}

/** One condition of an `elemMatch` value form: its MongoDB operator, operand and BSON types (D53). */
interface ValuePart {
  readonly op: string;
  readonly value: unknown;
  readonly types?: readonly string[];
}

const typedPart = (part: ValuePart): MongoFilter => ({ [part.op]: part.value, ...(part.types === undefined ? {} : { $type: [...part.types] }) });

// ELEM_MATCH, D25, D37: value form (conditions on the element itself, combined by `and`) and
// document form (a filter). Anything else has no exact `$elemMatch` form.
function elemMatchFilter(field: string, c: Condition, ctx: Ctx): MongoFilter {
  const inner = c.operand as Filter;
  const conditions: Condition[] = [];
  forEachCondition(inner, (x) => conditions.push(x));
  const valueForm = conditions.length > 0 && conditions.every((x) => x.path.length === 0);
  if (valueForm) {
    const parts = inner.type === "and" ? inner.filters : [inner];
    // Each condition gives its alternatives: one, or for `in` one per numeric family of its list (D53).
    const alternatives: ValuePart[][] = [];
    const seen = new Set<string>();
    for (const part of parts) {
      const op = part.type === "condition" ? VALUE_FORM_OPS[part.op] : undefined;
      if (part.type !== "condition" || op === undefined || seen.has(op) || (part.op === "in" && (part.operand as unknown[]).includes(null))) {
        throw elemMatchError("only eq, gt, gte, lt, lte, in (without null) and like, each once and combined by and, apply to the element itself in MongoDB", c.path);
      }
      seen.add(op);
      if (part.op === "like") {
        alternatives.push([{ op, value: { $regularExpression: { pattern: likePattern(part.operand as string), options: "s" } }, types: STRING_TYPES }]);
        continue;
      }
      const value = operand(part, ctx.options);
      const values = part.op === "in" ? (value as unknown[]) : [value];
      // D53: an array or object operand holding numbers needs `$expr`, which cannot appear inside `$elemMatch`.
      if (values.some((v) => scalarTypes(v) === undefined && numericLeaves(v).length > 0)) {
        throw exactError("an array or object operand holding numbers cannot be compared exactly inside elemMatch in MongoDB ($expr cannot appear there)", c.path);
      }
      if (part.op !== "in") {
        alternatives.push([{ op, value, types: scalarTypes(value) }]);
        continue;
      }
      const groups = new Map<string, { types?: readonly string[]; values: unknown[] }>();
      for (const v of values) {
        const types = scalarTypes(v);
        const key = types?.join() ?? "";
        const group = groups.get(key) ?? { types, values: [] };
        group.values.push(v);
        groups.set(key, group);
      }
      alternatives.push(groups.size === 0 ? [{ op, value: [] }] : [...groups.values()].map((g) => ({ op, value: g.values, types: g.types })));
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
    if (parts.length > 1 && arrayOperand) throw elemMatchError("several conditions with an array operand have no exact form in MongoDB", c.path);
    // `in` over several numeric families is the `or` of one combination per family (only one `in`: each operator once).
    let combinations: ValuePart[][] = [[]];
    for (const options of alternatives) combinations = combinations.flatMap((combo) => options.map((option) => [...combo, option]));
    const whole: MongoFilter[] = [];
    const inside: MongoFilter[] = [];
    for (const combo of combinations) {
      // The element itself: every typed condition restricts the same value, so to the types all of them allow.
      const typed = combo.filter((part) => part.types !== undefined);
      const types = typed.length === 0 ? undefined : NUMERIC_TYPES.concat(STRING_TYPES).filter((t) => typed.every((part) => part.types?.includes(t)));
      if (types === undefined || types.length > 0) {
        whole.push({ [field]: { $elemMatch: { ...Object.fromEntries(combo.map((part) => [part.op, part.value])), ...(types === undefined ? {} : { $type: types }) } } });
      }
      inside.push({ [field]: { $elemMatch: { $all: combo.map((part) => ({ $elemMatch: typedPart(part) })) } } });
    }
    const branches = [...whole, ...inside];
    return branches.length === 1 ? (branches[0] as MongoFilter) : { $or: branches };
  }
  if (conditions.length === 0 || conditions.some((x) => x.path.length === 0)) {
    throw elemMatchError("an elemMatch operand must hold conditions on the element itself or on its fields, not both, and not none", c.path);
  }
  // MongoDB's document form skips elements that are not documents; the model applies the filter to
  // them with every field missing. Exact only when the filter does not match a document without fields.
  if (evaluate(inner, {}, { ecson: ctx.options?.ecson })) throw elemMatchError("the elemMatch filter matches an element without fields, which MongoDB skips", c.path);
  return { [field]: { $elemMatch: translate(inner, { options: ctx.options, nested: true }) } };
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

function translateCondition(c: Condition, ctx: Ctx): MongoFilter {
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
    const any = rest.length === 0 ? missing : { $or: [missing, translateCondition({ ...c, op: "in", operand: rest }, ctx)] };
    return c.op === "in" ? any : { $nor: [any] };
  }
  switch (c.op) {
    case "eq":
      return eqFilter(field, c, operand(c, ctx.options), ctx);
    case "ne": {
      // NULL_NE, D53: the complement of the exact equality, so `ne 5` matches a stored `5n`.
      const value = operand(c, ctx.options);
      if (scalarTypes(value) === undefined && numericLeaves(value).length === 0) return { [field]: { $ne: value } };
      return { $nor: [eqFilter(field, c, value, ctx)] };
    }
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      // ORDER_TYPES: range operands are scalars; MongoDB's type bracketing already keeps other types out,
      // except the other numeric types (D53).
      const value = operand(c, ctx.options);
      const types = scalarTypes(value);
      return types === undefined ? { [field]: { [`$${c.op}`]: value } } : typedCondition(c, { [`$${c.op}`]: value, $type: [...types] });
    }
    case "in":
      return inFilter(field, c, operand(c, ctx.options) as unknown[], ctx);
    case "nin": {
      const values = operand(c, ctx.options) as unknown[];
      if (values.every((v) => scalarTypes(v) === undefined && numericLeaves(v).length === 0)) return { [field]: { $nin: values } };
      return { $nor: [inFilter(field, c, values, ctx)] };
    }
    case "size":
      // D25: $size on dotted paths is unverified against array traversal; fail rather than approximate.
      if (c.path.length > 1) throw pathError("PATH_ARRAYS", "size on a multi-segment path cannot be expressed exactly in MongoDB", c.path);
      return { [field]: { $size: operand(c, ctx.options) } };
    case "exists":
      return { [field]: { $exists: c.operand } };
    case "like":
      return typedCondition(c, { $regex: { $regularExpression: { pattern: likePattern(c.operand as string), options: "s" } }, $type: STRING_TYPES });
    case "elemMatch":
      return elemMatchFilter(field, c, ctx);
    case "regex":
      return typedCondition(c, { $regex: regexOperand(c), $type: STRING_TYPES });
    case "all":
      return allFilter(field, c, ctx);
    default:
      throw new UnQueryError("OPS_UNSUPPORTED_FAIL", "unsupported", `operator "${c.op}" is not supported by ${NAME}`, c.path);
  }
}

// ARRAY_SET_ARRAYS_ONLY: only arrays match. D25: $all is an $and of per-value $elemMatch over every candidate
// array reached through intermediate arrays, not one candidate. D53: each `$elemMatch` restricts its own element.
function allFilter(field: string, c: Condition, ctx: Ctx): MongoFilter {
  if (c.path.length > 1) throw pathError("PATH_ARRAYS", "all on a multi-segment path cannot be expressed exactly in MongoDB", c.path);
  const values = operand(c, ctx.options) as unknown[];
  const structured: { value: unknown; leaves: Leaf[] }[] = [];
  const all = values.map((value) => {
    const types = scalarTypes(value);
    const leaves = types === undefined ? numericLeaves(value) : [];
    if (leaves.length > 0) structured.push({ value, leaves });
    return { $elemMatch: { $eq: value, ...(types === undefined ? {} : { $type: [...types] }) } };
  });
  const plain = { [field]: { $all: all } };
  if (structured.length === 0) return plain;
  if (ctx.nested) throw exactError("an array or object operand holding numbers cannot be compared exactly inside elemMatch in MongoDB ($expr cannot appear there)", c.path);
  const v = "$$v0";
  const each = structured.map(({ value, leaves }) => ({ $anyElementTrue: [{ $map: { input: v, as: "c0", in: typedEqExpr("$$c0", value, leaves) } }] }));
  return { $and: [plain, { $expr: { $let: { vars: { v0: exprField("$$CURRENT", field) }, in: { $cond: [{ $isArray: v }, { $and: each }, false] } } } }] };
}

// `$or: []` is invalid in MongoDB: or([]) matches nothing, written as nor of match-all (D25).
const MATCH_NOTHING: MongoFilter = { $nor: [{}] };

function translate(filter: Filter, ctx: Ctx): MongoFilter {
  switch (filter.type) {
    case "condition":
      return translateCondition(filter, ctx);
    case "not":
      return { $nor: [translate(filter.filter, ctx)] };
    case "and":
      return filter.filters.length === 0 ? {} : { $and: filter.filters.map((f) => translate(f, ctx)) };
    case "or":
      return filter.filters.length === 0 ? { ...MATCH_NOTHING } : { $or: filter.filters.map((f) => translate(f, ctx)) };
    case "nor":
      return filter.filters.length === 0 ? {} : { $nor: filter.filters.map((f) => translate(f, ctx)) };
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
  // D63: the filter document carries no collation, so every text condition must be `exact` (COLLATION_UNSUPPORTED_FAIL).
  const { filter: document, collation } = toMongoQuery(filter, options);
  if (collation.locale !== SIMPLE.locale) {
    throw new UnQueryError("COLLATION_UNSUPPORTED_FAIL", "unsupported", `a filter document alone cannot carry the collation of its conditions; use toMongoQuery, which returns the query option`);
  }
  return document;
}

/** A MongoDB filter document with the collation option its text conditions need (D63). */
export interface MongoQuery {
  readonly filter: MongoFilter;
  /** The `collation` option of the query: `{ locale: "simple" }` for `exact`, else the native collation named. */
  readonly collation: MongoCollation;
}

/**
 * Translates a filter into a filter document and the one collation option of the query (COLLATION_RESOLVE, D63):
 * `exact` (binary comparison, `{ locale: "simple" }`) or one native `mongodb:<locale>[/<strength>]` collation shared by
 * every text condition. `options.collation` gives the declared collation of a field. The named collations
 * `case-insensitive` and `case-accent-insensitive` fail (COLLATION_UNSUPPORTED_FAIL): no MongoDB collation strength
 * compares as Unicode case folding does (strength 2 also equates full-width and compatibility forms, D63).
 */
export function toMongoQuery(filter: Filter, options?: MongoOptions): MongoQuery {
  assertBuiltinDepth(filter); // M2: iterative, before the recursive walks below
  assertSupported(filter, supportedOperators, NAME);
  assertRegexComplexity(filter, options?.maxRegexComplexity); // D65: before the pattern reaches the database
  forEachCondition(filter, (c) => checkCondition(c, options?.ecson)); // hand-built nodes bypass condition()
  const collation = filterCollation(filter, options?.collation);
  return { filter: translate(filter, { options, nested: false }), collation };
}
