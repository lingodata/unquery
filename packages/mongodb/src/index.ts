import { supportedOperators } from "./translate.ts";

export { toMongoFilter, supportedOperators } from "./translate.ts";
export type { MongoFilter } from "./translate.ts";
export { defaultNativeValue, encodeOperand, encodeValue } from "./ejson.ts";
export type { Ejson, MongoOptions, NativeContext, NativeValue } from "./ejson.ts";

/** D23: conformance declaration of this translator. */
export const conformance = Object.freeze({
  spec: "unquery",
  version: "0.1.0",
  translator: "mongodb",
  level: "Core",
  sets: Object.freeze(["Array", "Regex"]),
  operators: Object.freeze([...supportedOperators]),
});
