// Expected forms of the translator's typed conditions (D53), for the unit tests.

/** The BSON types an encoded scalar operand may match: numbers by model type, other values none. */
function typesOf(value: unknown): string[] {
  const tag = typeof value === "object" && value !== null ? Object.keys(value)[0] : undefined;
  if (tag === "$numberInt" || tag === "$numberDouble") return ["int", "double"];
  if (tag === "$numberLong") return ["long"];
  if (tag === "$numberDecimal") return ["decimal"];
  throw new TypeError(`not a numeric operand: ${JSON.stringify(value)}`);
}

/** Operators `pred` on a one-segment path: on one array element, or on the value when it is no array. */
export const typed = (field: string, pred: Record<string, unknown>) => ({ $or: [{ [field]: { $elemMatch: pred } }, { [field]: { ...pred, $not: { $type: "array" } } }] });

/** A comparison with a numeric operand, restricted to the operand's BSON types. */
export const num = (field: string, op: string, value: unknown) => typed(field, { [op]: value, $type: typesOf(value) });

/** `in` over numbers of one model type. */
export const numIn = (field: string, values: unknown[]) => typed(field, { $in: values, $type: typesOf(values[0]) });

/** like and regex: strings only. */
export const str = (field: string, regex: unknown) => typed(field, { $regex: regex, $type: ["string"] });

/**
 * An array or object operand holding numbers: the plain condition followed by an `$expr` that checks the types
 * at each numeric position (its shape is checked against MongoDB in exact-types.test.ts). Returns the plain part.
 */
export function plainOf(filter: Record<string, unknown>): unknown {
  const parts = filter.$and as Record<string, unknown>[] | undefined;
  if (parts?.length !== 2 || !("$expr" in (parts[1] as object))) throw new TypeError(`not a plain condition with $expr: ${JSON.stringify(filter)}`);
  return parts[0];
}
