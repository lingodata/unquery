import { supportedOperators } from "./translate.ts";

export { NOTION_VERSION, supportedOperators, toNotionFilter } from "./translate.ts";
export type { NotionFilter, NotionOptions, NotionPropertyType } from "./translate.ts";

/** D23: conformance declaration of this translator. */
export const conformance = Object.freeze({
  spec: "unquery",
  version: "0.1.0",
  translator: "notion",
  level: null, // no `like`: Core (OPS_CORE) is not met
  sets: Object.freeze([] as string[]),
  missing: Object.freeze(["like", "size", "elemMatch"]), // Array is incomplete without `size` and `elemMatch`
  operators: Object.freeze([...supportedOperators]),
});
