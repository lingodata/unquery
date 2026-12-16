import { supportedOperators } from "./translate.ts";

export { toPostgresWhere, supportedOperators } from "./translate.ts";
export type { ColumnType, FieldMapping, PostgresOptions, PostgresQuery } from "./translate.ts";
export type { NativeContext, NativeValue } from "./operands.ts";
export { quoteIdentifier } from "./sql-builder.ts";
// D62: the SQL wrappers of a collation, for callers that sort or group under one (a CRUD provider's ORDER BY).
export { textKey } from "./collation.ts";
export type { ParamSink, TextKey } from "./collation.ts";

/** D23: conformance declaration of this translator. */
export const conformance = Object.freeze({
  spec: "unquery",
  version: "0.3.0",
  translator: "postgres",
  level: "Core",
  sets: Object.freeze(["Array", "Regex"]),
  operators: Object.freeze([...supportedOperators]),
});
