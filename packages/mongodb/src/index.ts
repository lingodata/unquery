import { supportedOperators } from "./translate.ts";

export { toMongoFilter, toMongoQuery, supportedOperators } from "./translate.ts";
export type { MongoFilter, MongoQuery } from "./translate.ts";
export { collationOption, filterCollation } from "./collation.ts";
export type { MongoCollation } from "./collation.ts";
export { defaultNativeValue, encodeOperand, encodeValue } from "./ejson.ts";
export type { Ejson, MongoOptions, NativeContext, NativeValue } from "./ejson.ts";

/** D23: conformance declaration of this translator. */
export const conformance = Object.freeze({
  spec: "unquery",
  version: "0.2.0",
  translator: "mongodb",
  level: "Core",
  sets: Object.freeze(["Array", "Regex"]),
  operators: Object.freeze([...supportedOperators]),
});
