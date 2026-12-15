// JSON syntax parser (spec section 2; D07, D16, D18, D20, D21).
import type { Codec } from "@ecson/core";
import { UnQueryError } from "./errors.ts";
import { and, condition, CORE_OPERATORS, elementCondition, nor, not, OPERATOR_SETS, or, type Filter, type Operator } from "./model.ts";
import { decodeOperand } from "./operand.ts";
import { checkDepth, finalizeFilter, type ParseOptions } from "./options.ts";
import { parsePath, type Path } from "./path.ts";
import { isPlainObject } from "./values.ts";

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

type JsonObject = Record<string, unknown>;

const OPERATORS: ReadonlySet<string> = new Set<string>([...CORE_OPERATORS, ...Object.values(OPERATOR_SETS).flat()]);
const LOGICAL = { "@and": and, "@or": or, "@nor": nor } as const;

function filterError(message: string): UnQueryError {
  return new UnQueryError("JSON_FILTER", "syntax", message);
}

function operatorObjectError(message: string, path?: Path): UnQueryError {
  return new UnQueryError("JSON_OPERATOR_OBJECT", "syntax", message, path);
}

function emptyListError(key: string, path?: Path): UnQueryError {
  return new UnQueryError("JSON_EMPTY_LISTS", "syntax", `${key} needs a non-empty array`, path);
}

// JSON_EMPTY_LISTS: operators whose operand is a list that must not be empty.
const LIST_OPERATORS: ReadonlySet<string> = new Set(["in", "nin", "all"]);

const isAt = (key: string): boolean => key.startsWith("@");

// D37: inside an elemMatch operand, paths are relative to the element and may be empty.
type Build = (path: Path, op: Operator, operand: unknown, ecson?: Codec, collation?: string) => Filter;
const DOCUMENT: Build = condition;
const ELEMENT: Build = elementCondition;

// D16: an operator object is a non-empty object whose keys ALL start with "@" (JSON_OPERATOR_OBJECT).
// `{}` is not one (it is eq {}, S09); a mix of "@" and other keys is rejected by the caller.
function isOperatorObject(value: unknown): value is JsonObject {
  if (!isPlainObject(value)) return false;
  const keys = Object.keys(value);
  return keys.length > 0 && keys.every(isAt);
}

function joinAnd(filters: Filter[]): Filter {
  // D07: one entry is the filter itself; several combine with `and`, in order, with no flattening.
  return filters.length === 1 ? (filters[0] as Filter) : and(filters);
}

/**
 * Filter for the value written under a field path (JSON_OPERATOR_OBJECT, JSON_IMPLICIT_EQ).
 * Used by the query string parser (D19); the result is not finalized, the caller does that.
 */
export function parseFieldValue(path: Path, value: JsonValue, options?: ParseOptions): Filter {
  return fieldValue(path, value, 1, options, DOCUMENT);
}

// `depth` is the level of the produced node (D20).
function fieldValue(path: Path, value: JsonValue, depth: number, options: ParseOptions | undefined, build: Build): Filter {
  checkDepth(depth);
  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (keys.some(isAt)) {
      if (!keys.every(isAt)) throw operatorObjectError("an object cannot mix keys that start with @ and keys that do not", path);
      return operatorObject(path, value, depth, options, build);
    }
  }
  return build(path, "eq", decodeOperand(value, options?.ecson), options?.ecson);
}

/** JSON_COLLATE: the `@collate` member of an operator object names the collation of its operators. */
const COLLATE = "@collate";

function collationOf(object: JsonObject, path: Path, inherited: string | undefined): string | undefined {
  if (!Object.hasOwn(object, COLLATE)) return inherited;
  const name = object[COLLATE];
  if (typeof name !== "string" || name === "") throw new UnQueryError("JSON_COLLATE", "syntax", "@collate needs a non-empty collation name", path);
  return name;
}

// ELEM_MATCH, ELEM_MATCH_FORMS, D37: an operand whose keys all start with "@" holds conditions on the
// element itself (value form, an operator object; `{}` matches every non-empty array, ELEM_MATCH_EMPTY);
// otherwise it is a filter with the element as the document. Any other operand fails (ELEM_MATCH_OPERAND).
function elemMatchOperand(path: Path, operand: unknown, depth: number, options: ParseOptions | undefined): Filter {
  if (!isPlainObject(operand)) throw new UnQueryError("ELEM_MATCH_OPERAND", "syntax", "@elemMatch needs an object operand", path);
  const keys = Object.keys(operand);
  if (keys.length === 0) return and([]);
  if (keys.every(isAt)) return operatorObject([], operand, depth, options, ELEMENT);
  return parseObject(operand, depth, options, ELEMENT);
}

// `inherited`: the `@collate` of an enclosing operator object (through `@not`), JSON_COLLATE.
function operatorObject(path: Path, object: JsonObject, depth: number, options: ParseOptions | undefined, build: Build, inherited?: string): Filter {
  const collation = collationOf(object, path, inherited);
  const keys = Object.keys(object).filter((key) => key !== COLLATE);
  if (keys.length === 0) throw new UnQueryError("JSON_COLLATE", "syntax", "@collate needs an operator beside it", path);
  const childDepth = keys.length > 1 ? depth + 1 : depth;
  checkDepth(depth);
  return joinAnd(
    keys.map((key): Filter => {
      const operand = object[key];
      if (key === "@not") {
        // `@not` under a field takes a non-empty operator object and negates it.
        if (!isOperatorObject(operand)) throw operatorObjectError("@not under a field needs a non-empty operator object", path);
        return not(operatorObject(path, operand, childDepth + 1, options, build, collation));
      }
      // ELEM_MATCH_FORMS: the value form of @elemMatch holds field operators, never logical ones.
      if (path.length === 0 && Object.hasOwn(LOGICAL, key)) {
        throw new UnQueryError("ELEM_MATCH_FORMS", "syntax", `${key} is not a field operator; combine conditions on the element in the filter form`, path);
      }
      const op = key.slice(1);
      // Checked before the operand is decoded, so an unknown operator is never masked by an operand error.
      if (!OPERATORS.has(op)) throw new UnQueryError("OPS_UNSUPPORTED_FAIL", "unsupported", `unknown operator "${key}"`, path);
      checkDepth(childDepth);
      if (op === "elemMatch") return build(path, "elemMatch", elemMatchOperand(path, operand, childDepth + 1, options), options?.ecson, collation);
      if (LIST_OPERATORS.has(op) && Array.isArray(operand) && operand.length === 0) throw emptyListError(key, path);
      return build(path, op as Operator, decodeOperand(operand, options?.ecson), options?.ecson, collation);
    }),
  );
}

function parseObject(value: unknown, depth: number, options: ParseOptions | undefined, build: Build = DOCUMENT): Filter {
  if (!isPlainObject(value)) throw filterError("a JSON filter must be a JSON object");
  checkDepth(depth); // during the descent: hostile nesting fails before the recursion gets deep
  const keys = Object.keys(value);
  if (keys.length === 0) return and([]); // D07: `{}` matches everything
  const childDepth = keys.length > 1 ? depth + 1 : depth;
  return joinAnd(
    keys.map((key): Filter => {
      const operand = value[key];
      if (key === "@not") return not(parseObject(operand, childDepth + 1, options, build));
      if (Object.hasOwn(LOGICAL, key)) {
        if (!Array.isArray(operand)) throw filterError(`${key} needs an array of filters`);
        if (operand.length === 0) throw emptyListError(key); // JSON_EMPTY_LISTS
        checkDepth(childDepth);
        return LOGICAL[key as keyof typeof LOGICAL](operand.map((child) => parseObject(child, childDepth + 1, options, build)));
      }
      if (isAt(key)) throw filterError(`unknown logical operator "${key}"`); // D16
      return fieldValue(parsePath(key), operand as JsonValue, childDepth, options, build);
    }),
  );
}

/**
 * JSON.parse that rejects numbers overflowing to infinity (D31): such a value is not the number the
 * text wrote. Only a SyntaxError means the text is not valid JSON. The scan is iterative (and no
 * reviver is used) so hostile nesting cannot overflow the stack.
 */
export function parseJsonText(text: string): unknown {
  const tree: unknown = JSON.parse(text);
  const stack: unknown[] = [tree];
  while (stack.length > 0) {
    const value = stack.pop();
    if (typeof value === "number" && !Number.isFinite(value)) {
      throw new UnQueryError("JSON_OPERANDS_ECSON", "operand", "a JSON number is too large and overflows to infinity");
    }
    if (typeof value !== "object" || value === null) continue;
    for (const child of Object.values(value)) stack.push(child);
  }
  return tree;
}

/** Parses a JSON filter (JSON text or an already parsed tree) into the abstract model (JSON_FILTER). */
export function parseJsonFilter(input: string | Record<string, JsonValue>, options?: ParseOptions): Filter {
  let tree: unknown = input;
  if (typeof input === "string") {
    try {
      tree = parseJsonText(input);
    } catch (error) {
      if (error instanceof UnQueryError) throw error;
      throw filterError("the filter text is not valid JSON");
    }
  }
  return finalizeFilter(parseObject(tree, 1, options), options);
}
