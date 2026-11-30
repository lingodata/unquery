// Negation pushed to the leaves (D27): Notion has no `not`, so `not` and `nor` become
// `and`/`or` over signed conditions by De Morgan. Each signed leaf is later mapped to its exact
// complement, never by negating an already translated Notion condition.
import type { Condition, Filter } from "@unquery/core";

export type Signed =
  | { readonly kind: "and" | "or"; readonly children: readonly Signed[] }
  | { readonly kind: "leaf"; readonly condition: Condition; readonly negated: boolean };

/** Negation normal form of `filter` (negated when `negated` is true). */
export function pushNegations(filter: Filter, negated = false): Signed {
  switch (filter.type) {
    case "condition":
      return { kind: "leaf", condition: filter, negated };
    case "not":
      return pushNegations(filter.filter, !negated);
    case "and":
    case "or": {
      const kind = (filter.type === "and") !== negated ? "and" : "or";
      return { kind, children: filter.filters.map((f) => pushNegations(f, negated)) };
    }
    case "nor":
      // nor(fs) = and(not f, ...); not nor(fs) = or(fs).
      return { kind: negated ? "or" : "and", children: filter.filters.map((f) => pushNegations(f, !negated)) };
    default:
      throw new TypeError(`unknown filter node type "${String((filter as { type?: unknown }).type)}"`);
  }
}
