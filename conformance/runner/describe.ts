// Host value description language and structural comparison of host values
// (common vector format, sections 3 and 4). Temporal and unknown tags are built through
// @ecson/core `decode`: the description names the value, ECSON only constructs it. Values of the
// bson, references and error type sets use the descriptions of ECSON's vector files (D47, D49).
import { bson, Decimal128, ObjectId } from "@ecson/bson";
import { createCodec, decode, OpaqueTemporal, Rel, UnknownTag } from "@ecson/core";

// The core type set only: an unknown tag description must stay an unknown tag (`$rel` and `$error`
// are known to the default codec, D49).
const core = createCodec({ typeSets: { references: false, error: false } });

const ERRORS: Readonly<Record<string, ErrorConstructor>> = { Error, EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError };

// `{ "type": "error", "name", "message", "cause"?, "props"? }` (ECSON common format, section 4): the
// native error of that name, or an `Error` whose own `name` is `name`.
function errorValue(d: Record<string, unknown>): Error {
  const name = d.name as string;
  const options = Object.hasOwn(d, "cause") ? { cause: fromDescription(d.cause) } : undefined;
  const ctor = Object.hasOwn(ERRORS, name) ? ERRORS[name]! : Error;
  const value = new ctor(d.message as string, options);
  if (ctor === Error && name !== "Error") value.name = name;
  for (const [key, member] of Object.entries((d.props ?? {}) as Record<string, unknown>)) (value as unknown as Record<string, unknown>)[key] = fromDescription(member);
  return value;
}

const TEMPORAL_KINDS = ["Instant", "ZonedDateTime", "PlainDateTime", "PlainDate", "PlainTime", "PlainYearMonth", "PlainMonthDay", "Duration"];

const BYTES_KINDS: Record<string, number> = {
  ArrayBuffer: 1,
  Buffer: 1,
  Int8Array: 1,
  Uint8Array: 1,
  Uint8ClampedArray: 1,
  Int16Array: 2,
  Uint16Array: 2,
  Float16Array: 2,
  Int32Array: 4,
  Uint32Array: 4,
  Float32Array: 4,
  Float64Array: 8,
  BigInt64Array: 8,
  BigUint64Array: 8,
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function own(target: Record<string, unknown>, key: string, value: unknown): void {
  // defineProperty keeps "__proto__" an own data property.
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

function bytesOf(kind: string, base64: unknown): unknown {
  const size = BYTES_KINDS[kind];
  if (size === undefined) throw new Error(`description: unknown bytes kind "${kind}"`);
  if (typeof base64 !== "string") throw new Error("description: bytes needs a base64 string");
  const binary = atob(base64);
  if (binary.length % size !== 0) throw new Error(`description: ${binary.length} bytes is not a multiple of ${size} (${kind})`);
  const raw = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  if (kind === "ArrayBuffer") return raw.buffer;
  if (kind === "Buffer") {
    const buffer = (globalThis as { Buffer?: { from(b: ArrayBuffer): unknown } }).Buffer;
    if (buffer === undefined) throw new Error("description: Buffer is not available");
    return buffer.from(raw.buffer);
  }
  const ctor = (globalThis as Record<string, unknown>)[kind] as (new (b: ArrayBuffer) => unknown) | undefined;
  if (ctor === undefined) throw new Error(`description: ${kind} is not available`);
  return new ctor(raw.buffer); // little-endian hosts only (every supported runtime)
}

function list(d: Record<string, unknown>, key: string): unknown[] {
  const value = d[key];
  if (!Array.isArray(value)) throw new Error(`description: "${String(d.type)}" needs an array "${key}"`);
  return value;
}

// Section 4.1: host values outside the ECSON model, as built by the ECSON TypeScript runner.
class OutOfModelPoint {
  x = 1;
}

// Description `toJSON`: an instance of an unregistered class, without a tag, whose toJSON returns `value`.
class WithToJSON {
  readonly #value: unknown;
  constructor(value: unknown) {
    this.#value = value;
  }
  toJSON(): unknown {
    return this.#value;
  }
}

function hostValue(name: unknown): unknown {
  switch (name) {
    case "function":
      return () => 1;
    case "function-with-tojson":
      return Object.assign(() => 1, { toJSON: () => "called" });
    case "class-constructor":
      return class Point {};
    case "class-instance":
      return new OutOfModelPoint();
    case "error":
      return new Error("x");
    case "weakmap":
      return new WeakMap();
    case "weakset":
      return new WeakSet();
    case "dataview":
      return new DataView(new ArrayBuffer(2));
    case "boxed-string":
      return new String("x");
    case "boxed-number":
      return new Number(2);
    case "boxed-boolean":
      return new Boolean(false);
    case "symbol-key-object":
      return { [Symbol("k")]: 1 };
    case "promise":
      return Promise.resolve(1);
    default:
      throw new Error(`description: unknown host value "${String(name)}"`);
  }
}

/** Builds the host value that the description `d` names (common format, section 4). */
export function fromDescription(d: unknown): unknown {
  if (d === null || typeof d === "boolean" || typeof d === "string") return d;
  if (typeof d === "number") {
    if (!Number.isFinite(d) || Object.is(d, -0)) throw new Error(`description: number ${String(d)} must be written as { "type": "number" }`);
    return d;
  }
  if (Array.isArray(d)) return d.map(fromDescription);
  if (!isRecord(d)) throw new Error("description: unsupported JSON value");
  switch (d.type) {
    case "object": {
      const out: Record<string, unknown> = {};
      if (d.entries !== undefined) {
        for (const entry of list(d, "entries")) {
          if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string") throw new Error("description: object entries are [key, description] pairs");
          own(out, entry[0], fromDescription(entry[1]));
        }
      } else if (isRecord(d.value)) {
        for (const key of Object.keys(d.value)) own(out, key, fromDescription(d.value[key]));
      } else throw new Error('description: object needs "entries" or "value"');
      return out;
    }
    case "array":
      return list(d, "values").map(fromDescription);
    case "undefined":
      return undefined;
    case "number": {
      const table: Record<string, number> = { NaN: NaN, Infinity: Infinity, "-Infinity": -Infinity, "-0": -0 };
      const value = table[d.value as string];
      if (value === undefined) throw new Error(`description: unknown number "${String(d.value)}"`);
      return value;
    }
    case "bigint":
      if (typeof d.value !== "string" || !/^-?\d+$/.test(d.value)) throw new Error("description: bigint needs a decimal string");
      return BigInt(d.value);
    case "date": {
      if (d.value === null) return new Date(NaN);
      if (typeof d.value !== "string") throw new Error("description: date needs a string or null");
      return new Date(d.value);
    }
    case "regexp":
      return new RegExp(d.source as string, d.flags as string | undefined);
    case "set":
      return new Set(list(d, "values").map(fromDescription));
    case "map":
      return new Map(
        list(d, "entries").map((e) => {
          if (!Array.isArray(e) || e.length !== 2) throw new Error("description: map entries are [key, value] pairs");
          return [fromDescription(e[0]), fromDescription(e[1])] as const;
        }),
      );
    case "bytes":
      return bytesOf(d.kind as string, d.base64);
    case "temporal": {
      if (typeof d.kind !== "string" || !TEMPORAL_KINDS.includes(d.kind)) throw new Error(`description: unknown Temporal kind "${String(d.kind)}"`);
      return decode({ [`$${d.kind.toLowerCase()}`]: d.value } as never);
    }
    case "unknown": {
      const value = core.decode({ [d.tag as string]: d.value } as never);
      if (!(value instanceof UnknownTag)) throw new Error(`description: tag ${String(d.tag)} is known to ECSON, not an unknown tag`);
      return value;
    }
    case "bson.decimal128":
      return new Decimal128(d.value as string);
    case "bson.objectId":
      return new ObjectId(d.hex as string);
    case "rel":
      return new Rel(d.value);
    case "error":
      return errorValue(d);
    case "host":
      return hostValue(d.name);
    case "toJSON":
      return new WithToJSON(fromDescription(d.value));
    default:
      throw new Error(`description: unsupported type "${String(d.type)}"`);
  }
}

// ---- structural comparison (section 3, "Comparing host values") ----

const extensions = createCodec({ types: [bson] });
const isExtension = (v: object): boolean => v instanceof Decimal128 || v instanceof ObjectId || v instanceof Rel || v instanceof Error;

function temporalParts(v: unknown): { kind: string; text: string } | undefined {
  if (v instanceof OpaqueTemporal) return { kind: v.kind, text: v.value };
  const native = (globalThis as { Temporal?: Record<string, unknown> }).Temporal;
  if (native === undefined || typeof v !== "object" || v === null) return undefined;
  for (const kind of TEMPORAL_KINDS) {
    const cls = native[kind];
    if (typeof cls === "function" && v instanceof cls) return { kind, text: String(v) };
  }
  return undefined;
}

function bytesView(v: unknown): Uint8Array | undefined {
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  return undefined;
}

const isPlain = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== "object" || v === null) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

function sameSequence(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((x, i) => hostEquals(x, b[i]));
}

/**
 * Structural equality of host values: NaN equals NaN, -0 differs from 0, dates by time value
 * (invalid equal), symbols by registry key or description, bytes by kind and content, arrays,
 * sets and maps in order, plain objects by members in any order, Temporal by kind and string
 * (native and opaque alike), unknown tags by tag and raw JSON, values of the bson, references and
 * error type sets by class and serialized form (object members in order).
 */
export function hostEquals(a: unknown, b: unknown): boolean {
  if (typeof a === "symbol" || typeof b === "symbol") {
    if (typeof a !== "symbol" || typeof b !== "symbol") return false;
    const keyA = Symbol.keyFor(a);
    const keyB = Symbol.keyFor(b);
    return keyA !== undefined || keyB !== undefined ? keyA === keyB : a.description === b.description;
  }
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return Object.is(a, b);
  const ta = temporalParts(a);
  const tb = temporalParts(b);
  if (ta !== undefined || tb !== undefined) return ta !== undefined && tb !== undefined && ta.kind === tb.kind && ta.text === tb.text;
  if (isExtension(a) || isExtension(b)) {
    return a.constructor === b.constructor && JSON.stringify(extensions.encode(a)) === JSON.stringify(extensions.encode(b));
  }
  if (a instanceof UnknownTag || b instanceof UnknownTag) {
    return a instanceof UnknownTag && b instanceof UnknownTag && a.tag === b.tag && hostEquals(a.value, b.value);
  }
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && sameSequence(a, b);
  if (a instanceof Date || b instanceof Date) {
    if (!(a instanceof Date) || !(b instanceof Date)) return false;
    return Object.is(a.getTime(), b.getTime());
  }
  if (a instanceof RegExp || b instanceof RegExp) {
    return a instanceof RegExp && b instanceof RegExp && a.source === b.source && a.flags === b.flags;
  }
  if (a instanceof Set || b instanceof Set) return a instanceof Set && b instanceof Set && sameSequence([...a], [...b]);
  if (a instanceof Map || b instanceof Map) {
    return a instanceof Map && b instanceof Map && a.size === b.size && sameSequence([...a].flat(), [...b].flat());
  }
  const bytesA = bytesView(a);
  const bytesB = bytesView(b);
  if (bytesA !== undefined || bytesB !== undefined) {
    if (bytesA === undefined || bytesB === undefined || a.constructor !== b.constructor) return false;
    return bytesA.length === bytesB.length && bytesA.every((v, i) => v === bytesB[i]);
  }
  if (!isPlain(a) || !isPlain(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && hostEquals(a[k], b[k]));
}
