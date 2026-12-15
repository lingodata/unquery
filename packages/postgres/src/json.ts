// `json` columns (D10, D11, D26, D55, D56): a `jsonb` column holds the plain JSON tree of a subtree of the
// document, under the caller's storage invariant (see jsonForm). MISSING is SQL NULL; JSON null is
// 'null'::jsonb.
import { typeOf, UnQueryError } from "@unquery/core";
import type { Condition, Path } from "@unquery/core";
import { jsonForm, LIKE_ESCAPE, regexMatch, storable, storableBound, type JsonEncoding } from "./operands.ts";
import type { TextKey } from "./collation.ts";
import type { ParamList } from "./sql-builder.ts";

const SYMBOLS: Readonly<Record<string, string>> = { gt: ">", gte: ">=", lt: "<", lte: "<=" };

type Bind = (value: unknown, cast: string) => string;

// One placeholder per distinct value within a predicate (each test runs on c.v and on a.v); bound on first
// use, so the placeholders follow the order of the text.
function binder(params: ParamList): Bind {
  const seen = new Map<string, string>();
  return (value, cast) => {
    const key = `${cast}\u0000${typeof value}\u0000${String(value)}`;
    let placeholder = seen.get(key);
    if (placeholder === undefined) {
      placeholder = params.add(value, cast);
      seen.set(key, placeholder);
    }
    return placeholder;
  };
}

const elements = (v: string): string => `jsonb_array_elements(CASE WHEN jsonb_typeof(${v}) = 'array' THEN ${v} END)`;

// D10, D36: candidate values as a subquery of one jsonb column `v`, one LATERAL level per element of `rest`.
// A name unwraps one level of array (PATH_ARRAYS) unless it follows an index or is the first element and
// `unwrapFirst` is false (an elemMatch element, D37); an index selects an element of an array (PATH_INDEX).
// Non-object values, absent keys and positions are NULL (MISSING); the last element is not unwrapped. Keys and
// indexes are bound parameters (SEC_BOUND_PARAMETERS); a key is the stored member name (`escapeName`), and a
// name no jsonb can hold is absent everywhere.
function candidates(base: string, rest: Path, params: ParamList, unwrapFirst: boolean, escapeName: (name: string) => string): string {
  let level = `(SELECT ${base} AS v)`;
  let unwrap = unwrapFirst;
  for (const element of rest) {
    if (typeof element === "number") {
      const index = params.add(element, "int");
      level = `(SELECT (CASE WHEN jsonb_typeof(p.v) = 'array' THEN p.v -> ${index} END) AS v FROM ${level} AS p(v))`;
      unwrap = false;
      continue;
    }
    const name = escapeName(element);
    const key = storable(name) ? params.add(name, "text") : undefined;
    const member = (v: string): string => (key === undefined ? "NULL::jsonb" : `CASE WHEN jsonb_typeof(${v}) = 'object' THEN ${v} -> ${key} END`);
    level = unwrap
      ? `(SELECT x.v FROM ${level} AS p(v) CROSS JOIN LATERAL (` +
        `SELECT ${member("p.v")} WHERE jsonb_typeof(p.v) IS DISTINCT FROM 'array' ` +
        `UNION ALL SELECT ${member("e.v")} ` +
        `FROM ${elements("p.v")} AS e(v)) AS x(v))`
      : `(SELECT ${member("p.v")} AS v FROM ${level} AS p(v))`;
    unwrap = true;
  }
  return level;
}

// D11, PATH_ARRAY_VALUE: the candidate matches as a whole or, for an array, by one element (one level).
function elementWise(test: (x: string) => string): string {
  return `(${test("c.v")} OR EXISTS (SELECT 1 FROM ${elements("c.v")} AS a(v) WHERE ${test("a.v")}))`;
}

// D56: a number operand against stored numbers. Stored numbers are finite (the storage invariant), so an
// infinite operand is above or below all of them; -0 is compared as 0 (jsonForm).
function numberRange(op: string, operand: number, bind: Bind): ((x: string) => string) | undefined {
  const isNumber = (x: string): string => `jsonb_typeof(${x}) = 'number'`;
  const up = op === "gt" || op === "gte";
  if (operand === Infinity) return up ? undefined : isNumber;
  if (operand === -Infinity) return up ? isNumber : undefined;
  const symbol = SYMBOLS[op] as string;
  const text = JSON.stringify(Object.is(operand, -0) ? 0 : operand);
  return (x) => `(${isNumber(x)} AND ${x} ${symbol} ${bind(text, "jsonb")})`;
}

// D56, ORDER_STRINGS: a string operand against stored strings, in code point order (UTF-8 bytes under "C"). A
// string no jsonb can hold is replaced by its storable bound (storableBound).
function stringRange(op: string, operand: string, bind: Bind, key: TextKey): (x: string) => string {
  const up = op === "gt" || op === "gte";
  let symbol = SYMBOLS[op] as string;
  let text = operand;
  if (!storable(operand)) {
    text = storableBound(operand);
    symbol = up ? ">=" : "<";
  }
  return (x) => `(jsonb_typeof(${x}) = 'string' AND ${key.left(`(${x} #>> '{}')`)} ${symbol} ${key.right(bind(text, "text"))})`;
}

/** Translates an elemMatch operand for one array element (D37), given the alias of the element. */
export type ElementFilter = (alias: string) => string;

/** What a json predicate needs besides the condition. */
export interface JsonContext {
  readonly params: ParamList;
  readonly encoding: JsonEncoding;
  /** The collation of the condition's strings (D62). */
  readonly text: TextKey;
}

/**
 * Predicate of one condition on a path inside a `json` column (D26, D55, D56): `base` is the jsonb expression
 * and `rest` the segments below it. Handles eq, ranges, like, regex, exists, elemMatch, all and size (ne, in
 * and nin are rewritten by the caller). The result is always TRUE or FALSE, never NULL.
 */
export function jsonPredicate(
  c: Condition,
  base: string,
  rest: Path,
  ctx: JsonContext,
  unwrapFirst: boolean,
  elementFilter: ElementFilter | undefined,
  alias: string,
): string {
  const { op, operand, path } = c;
  const { params, encoding, text: key } = ctx;
  const bind = binder(params);
  // Operands are checked before any parameter is registered.
  let range: ((x: string) => string) | undefined;
  if (Object.hasOwn(SYMBOLS, op)) {
    const value = encoding.view(operand);
    if (typeof value === "number") range = numberRange(op, value, bind);
    else if (typeof value === "string") range = stringRange(op, value, bind, key);
    else if (jsonForm(operand, encoding) !== undefined) {
      // A typed value the caller stores in a native form (nativeValue): jsonb has no order for it.
      throw new UnQueryError("PROVIDER_EXACT_OR_FAIL", "translation", `a range over the native form of a ${typeOf(value)} in a json column has no exact order`, path);
    }
    // NO_COERCION: no stored value has the operand's type (bigint, decimal, date, Temporal).
    if (range === undefined) return "FALSE";
  }
  let regex: { operator: string; pattern: string } | undefined;
  if (op === "regex") regex = regexMatch(operand, path);
  if (op === "like" && !storable(operand as string)) return "FALSE"; // no stored string holds the literal
  let tree: unknown;
  if (op === "eq" && operand !== null && operand !== undefined) {
    tree = jsonForm(operand, encoding);
    if (tree === undefined) return "FALSE"; // no stored value equals it (NO_COERCION)
    // D62: a named collation compares transformed texts, which jsonb equality cannot do inside an array or object.
    if (key.transformed && typeof operand !== "string" && JSON.stringify(tree).includes('"')) {
      throw new UnQueryError("COLLATION_UNSUPPORTED_FAIL", "unsupported", `the collation "${key.name}" is not applied inside an array or object operand on a json path`, path);
    }
  }
  let trees: unknown[] = [];
  if (op === "all") {
    trees = (operand as unknown[]).map((w) => jsonForm(w, encoding));
    if (trees.includes(undefined)) return "FALSE"; // a value no element can equal
  }
  const cands = candidates(base, rest, params, unwrapFirst, encoding.escapeName);
  const some = (where: string): string => `EXISTS (SELECT 1 FROM ${cands} AS c(v) WHERE ${where})`;
  switch (op) {
    case "exists": {
      const present = some("c.v IS NOT NULL"); // NULL_EXISTS: JSON null is present
      return operand === true ? present : `NOT (${present})`;
    }
    case "eq": {
      if (operand === null) {
        // NULL_EQ, PATH_ARRAY_EMPTY, D11: no candidate (empty array), a MISSING candidate, null, or an array
        // holding null.
        return `(NOT EXISTS (SELECT 1 FROM ${cands} AS c(v)) OR ${some(`c.v IS NULL OR ${elementWise((x) => `${x} = 'null'::jsonb`)}`)})`;
      }
      if (operand === undefined) {
        // NULL_UNDEFINED_OPERAND, S35: like eq null without the null values.
        return `(NOT EXISTS (SELECT 1 FROM ${cands} AS c(v)) OR ${some("c.v IS NULL")})`;
      }
      // D62: a string operand under a named collation compares the transformed texts.
      if (key.transformed && typeof operand === "string") {
        const value = bind(operand, "text");
        return some(elementWise((x) => `(jsonb_typeof(${x}) = 'string' AND ${key.left(`(${x} #>> '{}')`)} = ${key.right(value)})`));
      }
      // EQUALITY_VALUES, D12: jsonb equality is numeric for numbers, ordered for arrays, key-order independent
      // for objects and never across types, which is the model's equality on plain JSON.
      const value = bind(JSON.stringify(tree), "jsonb");
      return some(elementWise((x) => `${x} = ${value}`));
    }
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      // D12, NO_COERCION: only values of the operand's type compare.
      return some(elementWise(range as (x: string) => string));
    case "like": {
      // D13, LIKE_ESCAPE: the model only admits `\%`, `\_` and `\\`, which PostgreSQL reads the same with `\`
      // as the escape character; case-sensitive, whole string.
      const pattern = key.right(params.add(operand, "text"));
      return some(elementWise((x) => `(jsonb_typeof(${x}) = 'string' AND ${key.left(`(${x} #>> '{}')`)} LIKE ${pattern} ${LIKE_ESCAPE})`));
    }
    case "regex": {
      const { operator, pattern } = regex as { operator: string; pattern: string };
      const value = params.add(pattern, "text");
      return some(elementWise((x) => `(jsonb_typeof(${x}) = 'string' AND (${x} #>> '{}') ${operator} ${value})`));
    }
    case "elemMatch":
      // ELEM_MATCH, ARRAY_SET_ARRAYS_ONLY, D37: an array candidate with an element that matches the operand.
      return some(`EXISTS (SELECT 1 FROM ${elements("c.v")} AS ${alias}(v) WHERE ${(elementFilter as ElementFilter)(alias)})`);
    case "all": {
      // ARRAY_SET_ARRAYS_ONLY: only an array candidate, by its own elements.
      const parts = trees.map((w) => `EXISTS (SELECT 1 FROM ${elements("c.v")} AS a(v) WHERE a.v = ${bind(JSON.stringify(w), "jsonb")})`);
      return some([`jsonb_typeof(c.v) = 'array'`, ...parts].join(" AND "));
    }
    case "size":
      // ARRAY_SET_ARRAYS_ONLY: the length of the candidate array itself.
      return some(`jsonb_array_length(CASE WHEN jsonb_typeof(c.v) = 'array' THEN c.v END) = ${params.add(operand, "bigint")}`);
    default:
      throw new UnQueryError("OPS_UNSUPPORTED_FAIL", "unsupported", `operator "${op}" is not supported on json paths`, path);
  }
}
