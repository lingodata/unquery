// JSON form of the filter model (D06): conditions `{ path, op, operand }` with the operand as an
// ECSON tree, logical nodes `{ and | or | nor: [...] }` and `{ not: {...} }`.
import type { Path } from "./path.ts";
import type { Codec } from "@ecson/core";
import { and, condition, elementCondition, nor, not, or, type Filter, type Operator } from "./model.ts";
import { UnQueryError } from "./errors.ts";
import { decodeOperand, encodeOperand } from "./operand.ts";
import { assertBuiltinDepth, checkDepth, finalizeFilter } from "./options.ts";
import { isPlainObject } from "./values.ts";

export type ModelJson = { path: (string | number)[]; op: string; operand: unknown; collation?: string } | { and: ModelJson[] } | { or: ModelJson[] } | { nor: ModelJson[] } | { not: ModelJson };

/** Writes `filter` as plain JSON (D06); operands are encoded with ECSON (D21). */
export function toModelJson(filter: Filter, codec?: Codec): ModelJson {
  assertBuiltinDepth(filter); // M2: iterative, before the recursion below
  return writeModelJson(filter, codec);
}

// JSON_OPERANDS_IN_MODEL (D35): an operand outside the ECSON model (of `codec`, when given) fails,
// with the field path of the condition; it is never written as `null` or left out.
function writeOperand(path: Path, operand: unknown, codec: Codec | undefined): unknown {
  try {
    return encodeOperand(operand, codec);
  } catch (error) {
    if (error instanceof UnQueryError && error.code === "JSON_OPERANDS_IN_MODEL" && error.path === undefined) {
      throw new UnQueryError(error.code, error.category, error.message, path);
    }
    throw error;
  }
}

function writeModelJson(filter: Filter, codec: Codec | undefined): ModelJson {
  switch (filter.type) {
    case "condition": {
      // D37: the elemMatch operand is a filter, written in the same form. D61: the collation, when named.
      const operand = filter.op === "elemMatch" ? writeModelJson(filter.operand as Filter, codec) : writeOperand(filter.path, filter.operand, codec);
      return filter.collation === undefined ? { path: [...filter.path], op: filter.op, operand } : { path: [...filter.path], op: filter.op, operand, collation: filter.collation };
    }
    case "not":
      return { not: writeModelJson(filter.filter, codec) };
    case "and":
    case "or":
    case "nor":
      return { [filter.type]: filter.filters.map((f) => writeModelJson(f, codec)) } as ModelJson;
    default:
      throw new TypeError(`unknown filter node type "${String((filter as { type?: unknown }).type)}"`);
  }
}

const LOGICAL = { and, or, nor } as const;
const CONDITION_KEYS = ["path", "op", "operand"];
const OPTIONAL_CONDITION_KEYS = ["collation"];

// A condition node has exactly the condition keys, plus optional ones (D61: `collation`).
const sameKeys = (object: Record<string, unknown>, keys: readonly string[]): boolean => {
  const own = Object.keys(object).filter((k) => !OPTIONAL_CONDITION_KEYS.includes(k));
  return own.length === keys.length && keys.every((k) => Object.hasOwn(object, k));
};

// `element`: inside an elemMatch operand, where paths are relative and may be empty (D37).
function build(json: unknown, depth: number, codec: Codec | undefined, element = false): Filter {
  checkDepth(depth); // stack guard for hostile nesting (D20)
  if (!isPlainObject(json)) throw new TypeError("a model JSON node must be a plain object");
  if (sameKeys(json, CONDITION_KEYS)) {
    // The builder validates path, operator and operand like parsed input (D08).
    const builder = element ? elementCondition : condition;
    const operand = json.op === "elemMatch" ? build(json.operand, depth + 1, codec, true) : decodeOperand(json.operand, codec);
    if (Object.hasOwn(json, "collation") && typeof json.collation !== "string") throw new TypeError("the collation of a model JSON condition must be a string");
    return builder(json.path as Path, json.op as Operator, operand, codec, json.collation as string | undefined);
  }
  const keys = Object.keys(json);
  const key = keys[0];
  if (keys.length === 1 && key !== undefined) {
    const value = json[key];
    if (key === "not") return not(build(value, depth + 1, codec, element));
    if (Object.hasOwn(LOGICAL, key)) {
      if (!Array.isArray(value)) throw new TypeError(`${key} needs an array of model nodes`);
      return LOGICAL[key as keyof typeof LOGICAL](value.map((child) => build(child, depth + 1, codec, element)));
    }
  }
  throw new TypeError("a model JSON node must be a condition { path, op, operand } or a single and/or/nor/not key");
}

/**
 * Reads the JSON form of the model (D06) back into a filter, rebuilding it through the builders so an
 * invalid model fails like parsed input (UnQueryError); a malformed shape throws TypeError (D33).
 */
export function fromModelJson(json: unknown, codec?: Codec): Filter {
  return finalizeFilter(build(json, 1, codec), undefined);
}
