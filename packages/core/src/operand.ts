// The single point where ECSON operands are decoded and encoded (D21, D29), and where an operand
// outside the ECSON model is rejected (JSON_OPERANDS_IN_MODEL, D35).
import type { Path } from "./path.ts";
import { CORE_TAGS, createCodec, decode, EcsonError, isTypedValue, type Codec, type OutOfModelEntry, type OutOfModelReason } from "@ecson/core";
import { UnQueryError } from "./errors.ts";
import { typeOf, type ValueView } from "./values.ts";

// JSON_OPERANDS_IN_MODEL: a value that ECSON would serialize with loss. Since ECSON c94d306 `encode`
// never fails for such a value: it serializes like JSON.stringify (a function becomes `null`,
// `{ a: fn }` becomes `{}`), which would silently turn an operand into another one (`eq null` matches
// missing fields). UnQuery reads the out-of-model report (`OUT_OF_MODEL_REPORT`) and fails instead.
class OutOfModel extends Error {
  readonly entry: OutOfModelEntry;
  constructor(entry: OutOfModelEntry) {
    super(entry.reason);
    this.entry = entry;
  }
}

// The default model (D49): the core types and the References and Error sets, which every
// `@ecson/core` codec has on by default (the same codec as `decode`); the first report stops
// serialization.
const strictCodec: Codec = createCodec({
  onOutOfModel(entry) {
    throw new OutOfModel(entry);
  },
});

// The core type set only (D49): reads an extension tree as an `UnknownTag` (D47), and checks a class
// object that a caller's codec does not know against the core model.
const coreCodec: Codec = createCodec({
  typeSets: { references: false, error: false },
  onOutOfModel(entry) {
    throw new OutOfModel(entry);
  },
});

const REASONS: Readonly<Record<OutOfModelReason, string>> = {
  function: "a function",
  toJSON: "an object of a class without a tag, written through its toJSON method",
  boxed: "a boxed primitive",
  object: "an object of a class without a tag",
  "symbol-key": "an object with symbol keys",
};

function inModelError(entry: OutOfModelEntry, path?: Path): UnQueryError {
  const where = entry.path.length === 0 ? "the operand" : `operand member ${entry.path.map(String).join(".")}`;
  return new UnQueryError(
    "JSON_OPERANDS_IN_MODEL",
    "operand",
    `${where} is outside the ECSON model (${REASONS[entry.reason]}); it is never replaced by null or omitted`,
    path,
  );
}

// JSON_OPERANDS_ECSON: an ECSON failure is an operand error; the ECSON code stays in the message.
// JSON_OPERANDS_IN_MODEL: a value outside the model.
function convert(error: unknown, path?: Path): never {
  if (error instanceof OutOfModel) throw inModelError(error.entry, path);
  if (error instanceof EcsonError) {
    throw new UnQueryError("JSON_OPERANDS_ECSON", "operand", error.message, path ?? error.path.map(String));
  }
  throw error;
}

const isPlain = (value: object): value is Record<string, unknown> => {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const fail = (path: readonly (string | number)[], reason: OutOfModelReason, value: unknown): never => {
  throw new OutOfModel({ path: [...path], reason, value });
};

const ownTag = (tree: unknown): string | undefined => (isTypedValue(tree) ? (Object.keys(tree)[0] as string) : undefined);
const member = (tree: unknown, key: string | number): unknown =>
  typeof tree === "object" && tree !== null && Object.hasOwn(tree, key) ? (tree as Record<string | number, unknown>)[key] : undefined;

// With a caller's codec (D35): the value is encoded once, then walked side by side with its tree
// (iteratively; ECSON already failed on cycles and on depth). A node written as a typed value of the
// codec's own (application or extension type, registered `$class`) is in the caller's model and its
// type serializes its contents. A core tag does not count (a core tag on a value that is not a core
// value comes from `toJSON`, such as a Date). Arrays, plain objects, sets and maps are walked; any other
// object must be a core value without members (Date, RegExp, bytes, Temporal, unknown tag).
function encodeWithCodec(root: unknown, codec: Codec): unknown {
  const result = codec.encode(root);
  const stack: { value: unknown; tree: unknown; path: readonly (string | number)[] }[] = [{ value: root, tree: result, path: [] }];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    const { value, tree, path } = item;
    if ((typeof value !== "object" && typeof value !== "function") || value === null) continue;
    const tag = ownTag(tree);
    if (tag !== undefined && !(CORE_TAGS as readonly string[]).includes(tag)) continue;
    if (typeof value === "function") fail(path, "function", value);
    const push = (child: unknown, childTree: unknown, key: string | number): void => {
      stack.push({ value: child, tree: childTree, path: [...path, key] });
    };
    if (Array.isArray(value)) {
      value.forEach((child, i) => push(child, member(tree, i), i));
    } else if (isPlain(value)) {
      if (Object.getOwnPropertySymbols(value).some((k) => Object.prototype.propertyIsEnumerable.call(value, k))) fail(path, "symbol-key", value);
      for (const key of Object.keys(value)) push(value[key], member(tree, key.startsWith("$") ? `$${key}` : key), key);
    } else if (value instanceof Map) {
      const entries = member(tree, "$map");
      let i = 0;
      for (const [k, v] of value) {
        const pair = member(entries, i);
        push(k, member(pair, 0), i);
        push(v, member(pair, 1), i++);
      }
    } else if (value instanceof Set) {
      const values = member(tree, "$set");
      let i = 0;
      for (const v of value) push(v, member(values, i), i++);
    } else {
      try {
        coreCodec.encode(value);
      } catch (error) {
        if (error instanceof OutOfModel) fail([...path, ...error.entry.path], error.entry.reason, error.entry.value);
        throw error;
      }
    }
  }
  return result;
}

/**
 * JSON_OPERANDS_IN_MODEL (D35): fails when ECSON would serialize `value` with loss (a function, an
 * object of a class without a tag, a boxed primitive, an object with symbol keys), at any depth, in the
 * core model, or, with `codec` (D47), in the model of the caller's codec (its types and registered
 * classes are part of it). A value that ECSON cannot serialize at all (circular, well-known symbol,
 * invalid known tag, deeper than 1000) fails with JSON_OPERANDS_ECSON. `path` is the field path of the
 * condition, carried by the error.
 */
export function assertInModel(value: unknown, path?: Path, codec?: Codec): void {
  try {
    if (codec === undefined) strictCodec.encode(value);
    else encodeWithCodec(value, codec);
  } catch (error) {
    convert(error, path);
  }
}

/**
 * D47, D49: reads a value of the extension types of `codec` (by default, the default model: References
 * and Error) as its ECSON tree read with the core type set only, so it compares like that tree: an
 * `UnknownTag` (same tag and same content), which for `$numberDecimal` is a decimal (D38). Only class
 * objects outside the core types are read; one the codec does not write with a tag outside the core
 * set stays as is. Each object is encoded once per view.
 */
export function extensionView(codec: Codec = strictCodec): ValueView {
  const seen = new WeakMap<object, unknown>();
  return (value) => {
    if (typeof value !== "object" || value === null || typeOf(value) !== "other") return value;
    if (seen.has(value)) return seen.get(value);
    let core: unknown = value;
    try {
      const tree = codec.encode(value);
      const tag = ownTag(tree);
      if (tag !== undefined && !(CORE_TAGS as readonly string[]).includes(tag)) core = coreCodec.decode(tree as never);
    } catch {
      // not serializable by the caller's codec: compared as before (by identity)
    }
    seen.set(value, core);
    return core;
  };
}

/** Decodes an ECSON tree (a typed operand or plain JSON value) into a host value. */
export function decodeOperand(tree: unknown, codec?: Codec): unknown {
  try {
    return codec === undefined ? decode(tree as never) : codec.decode(tree as never);
  } catch (error) {
    return convert(error);
  }
}

/**
 * Encodes a host value into an ECSON tree; a value outside the model fails (JSON_OPERANDS_IN_MODEL,
 * D35). With `codec`, its own types and registered classes are part of the model.
 */
export function encodeOperand(value: unknown, codec?: Codec): unknown {
  try {
    return codec === undefined ? strictCodec.encode(value) : encodeWithCodec(value, codec);
  } catch (error) {
    return convert(error);
  }
}
