import { assertBuiltinDepth, assertSupported, checkCondition, CORE_OPERATORS, forEachCondition, UnQueryError } from "@unquery/core";
import type { Condition, Filter, Operator, Path } from "@unquery/core";
import { pushNegations } from "./normalize.ts";
import type { Signed } from "./normalize.ts";
import { allTree, contradiction, eqTree, inTree, PROPERTY_TYPES, rangeTree } from "./properties.ts";
import type { NotionFilter, NotionPropertyType, Property, Tree } from "./properties.ts";

export type { NotionFilter, NotionPropertyType } from "./properties.ts";

export interface NotionOptions {
  /** Property name to Notion property type; only these properties can be filtered (D27). */
  properties: Readonly<Record<string, NotionPropertyType>>;
}

/** Notion API version whose filter shapes this translator writes (D27). */
export const NOTION_VERSION = "2026-03-11";

/** D23, D27: core minus `like` (S16) plus `all`; Notion cannot count options, so no `size`. */
export const supportedOperators: ReadonlySet<Operator> = new Set<Operator>([...[...CORE_OPERATORS].filter((op) => op !== "like"), "all"]);

const NAME = "the Notion translator";
// Notion: "Nesting is supported up to two levels deep".
const MAX_DEPTH = 2;

function property(path: Path, properties: NotionOptions["properties"]): Property {
  // PATH_INDEX: a property holds no array whose elements Notion can select.
  if (path.some((element) => typeof element === "number")) throw new UnQueryError("PATH_INDEX", "translation", "Notion cannot select an element of a property", path);
  if (path.length !== 1) {
    throw new UnQueryError("PATH_DOT_NOTATION", "translation", "Notion properties have no nested fields (quote a name that contains a dot)", path);
  }
  const name = path[0] as string;
  if (!Object.hasOwn(properties, name)) {
    throw new UnQueryError("OPS_UNSUPPORTED_FAIL", "translation", `property "${name}" is not in the Notion property map`, path);
  }
  const type = properties[name] as string;
  if (!PROPERTY_TYPES.has(type)) {
    throw new UnQueryError("OPS_UNSUPPORTED_FAIL", "translation", `Notion property type "${type}" is not supported by ${NAME}`, path);
  }
  return { name, type: type as NotionPropertyType, path };
}

function mapLeaf(c: Condition, negated: boolean, properties: NotionOptions["properties"]): Tree {
  const p = property(c.path, properties);
  switch (c.op) {
    case "eq":
      return eqTree(p, c.operand, negated);
    case "ne":
      return eqTree(p, c.operand, !negated); // NULL_NE
    case "in":
      return inTree(p, c.operand as unknown[], negated);
    case "nin":
      return inTree(p, c.operand as unknown[], !negated); // NULL_NE
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      return rangeTree(p, c.op, c.operand, negated);
    case "exists":
      // NULL_EXISTS: every mapped property is present.
      return c.operand !== negated;
    case "all":
      return allTree(p, c.operand as unknown[], negated);
    default:
      // Unreachable after assertSupported.
      throw new UnQueryError("OPS_UNSUPPORTED_FAIL", "unsupported", `operator "${c.op}" is not supported by ${NAME}`, c.path);
  }
}

function mapTree(s: Signed, properties: NotionOptions["properties"]): Tree {
  if (s.kind === "leaf") return mapLeaf(s.condition, s.negated, properties);
  return { kind: s.kind, children: s.children.map((child) => mapTree(child, properties)) };
}

// Folds constants and flattens `and` in `and` (`or` in `or`); single children are unwrapped.
function simplify(t: Tree): Tree {
  if (typeof t === "boolean" || t.kind === "leaf") return t;
  const identity = t.kind === "and";
  const out: Tree[] = [];
  for (const child of t.children) {
    const s = simplify(child);
    if (s === identity) continue;
    if (s === !identity) return !identity;
    if (typeof s !== "boolean" && s.kind === t.kind) out.push(...s.children);
    else out.push(s);
  }
  if (out.length === 0) return identity;
  return out.length === 1 ? (out[0] as Tree) : { kind: t.kind, children: out };
}

function depth(t: Tree): number {
  if (typeof t === "boolean" || t.kind === "leaf") return 0;
  return 1 + Math.max(...t.children.map(depth));
}

function emit(t: Tree): NotionFilter {
  if (typeof t === "boolean") throw new TypeError("constants are resolved before emitting");
  if (t.kind === "leaf") return t.filter;
  return { [t.kind]: t.children.map(emit) };
}

// D27: the first property of the filter, else the first supported property of the map.
function anchorProperty(filter: Filter, properties: NotionOptions["properties"]): Property {
  let first: Path | undefined;
  forEachCondition(filter, (c) => {
    first ??= c.path;
  });
  if (first !== undefined) return property(first, properties);
  const name = Object.keys(properties).find((k) => PROPERTY_TYPES.has(properties[k] as string));
  if (name === undefined) {
    throw new UnQueryError("OPS_CORE", "translation", "Notion cannot express a filter that matches nothing without a mapped property");
  }
  return property([name], properties);
}

/**
 * Translates a filter into the `filter` object of a Notion data source query (API
 * `NOTION_VERSION`), or `undefined` when it matches every page (D24, D27).
 */
export function toNotionFilter(filter: Filter, options: NotionOptions): NotionFilter | undefined {
  assertBuiltinDepth(filter); // M2: iterative, before the recursive walks below
  assertSupported(filter, supportedOperators, NAME);
  forEachCondition(filter, checkCondition); // hand-built nodes bypass condition()
  const { properties } = options;
  const tree = simplify(mapTree(pushNegations(filter), properties));
  if (tree === true) return undefined;
  if (tree === false) return emit(contradiction(anchorProperty(filter, properties)));
  if (depth(tree) > MAX_DEPTH) {
    // A source limit is never truncated (D27).
    throw new UnQueryError("SEC_LIMITS_FAIL", "translation", `Notion allows compound filters nested at most ${MAX_DEPTH} levels deep`);
  }
  return emit(tree);
}
