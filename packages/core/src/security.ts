// Resource limits and field access (spec section 5; D20).
import type { Path } from "./path.ts";
import { UnQueryError } from "./errors.ts";
import type { Filter } from "./model.ts";
import type { Limits } from "./options.ts";
import { regexComplexity } from "./regex-complexity.ts";

const LIMIT_KEYS = ["maxDepth", "maxConditions", "maxListLength", "maxRegexLength", "maxRegexComplexity", "maxLikeLength"] as const;

function limitError(message: string, path?: Path): UnQueryError {
  return new UnQueryError("SEC_LIMITS_FAIL", "limit", message, path);
}

/**
 * Visits every node with its 1-based model depth (root 1, each logical node adds 1), iteratively.
 * The operand of an elemMatch condition is visited one level below it (D37); `prefix` is the path of
 * the array whose elements the node applies to, so `prefix + path` is the path read in the document.
 */
function walk(filter: Filter, visit: (node: Filter, depth: number, prefix: Path) => void): void {
  const stack: { node: Filter; depth: number; prefix: Path }[] = [{ node: filter, depth: 1, prefix: [] }];
  for (let entry = stack.pop(); entry !== undefined; entry = stack.pop()) {
    const { node, depth, prefix } = entry;
    visit(node, depth, prefix);
    switch (node.type) {
      case "condition":
        if (node.op === "elemMatch" && typeof node.operand === "object" && node.operand !== null) {
          stack.push({ node: node.operand as Filter, depth: depth + 1, prefix: [...prefix, ...node.path] });
        }
        break;
      case "not":
        stack.push({ node: node.filter, depth: depth + 1, prefix });
        break;
      case "and":
      case "or":
      case "nor":
        if (!Array.isArray(node.filters)) throw new TypeError(`${node.type} needs an array of filters`);
        // Reversed, so conditions are visited in document order.
        for (let i = node.filters.length - 1; i >= 0; i--) stack.push({ node: node.filters[i] as Filter, depth: depth + 1, prefix });
        break;
      default:
        throw new TypeError(`unknown filter node type "${String((node as { type?: unknown }).type)}"`);
    }
  }
}

/**
 * SEC_LIMITS_FAIL, D20: fails when `filter` exceeds a limit; the filter is never truncated or simplified.
 * `maxDepth` is the depth of the final model (root 1, each logical node adds 1), the same definition
 * for every syntax; `maxConditions` counts the conditions of the whole filter; `maxListLength` applies
 * to `in` and `nin` operands; `maxRegexLength` is the length of the regex `source` (S20); `maxRegexComplexity`
 * bounds `regexComplexity(source)` (D65; `Infinity` turns it off, and only this key accepts it); `maxLikeLength`
 * is the length of a `like` pattern (D66). Only the keys given are checked: the default of `maxRegexComplexity`
 * is applied by the parsers and the consumers, not here.
 */
export function checkLimits(filter: Filter, limits: Limits): void {
  for (const key of LIMIT_KEYS) {
    const value = limits[key];
    if (value === undefined || (key === "maxRegexComplexity" && value === Infinity)) continue;
    if (!Number.isInteger(value) || value < 0) throw new TypeError(`limit ${key} must be a non-negative integer${key === "maxRegexComplexity" ? " or Infinity" : ""}`);
  }
  const { maxDepth, maxConditions, maxListLength, maxRegexLength, maxRegexComplexity, maxLikeLength } = limits;
  let conditions = 0;
  walk(filter, (node, depth) => {
    if (maxDepth !== undefined && depth > maxDepth) throw limitError(`the filter is nested deeper than ${maxDepth} levels`);
    if (node.type !== "condition") return;
    conditions++;
    if (maxConditions !== undefined && conditions > maxConditions) throw limitError(`the filter has more than ${maxConditions} conditions`, node.path);
    if (maxListLength !== undefined && (node.op === "in" || node.op === "nin") && Array.isArray(node.operand) && node.operand.length > maxListLength) {
      throw limitError(`the ${node.op} list has more than ${maxListLength} items`, node.path);
    }
    if (node.op === "regex") {
      const source = node.operand instanceof RegExp ? node.operand.source : String(node.operand);
      if (maxRegexLength !== undefined && source.length > maxRegexLength) throw limitError(`the regular expression is longer than ${maxRegexLength} characters`, node.path);
      // D65: measured before the pattern is compiled or sent anywhere.
      if (maxRegexComplexity !== undefined && maxRegexComplexity !== Infinity) {
        const complexity = regexComplexity(source);
        if (complexity > maxRegexComplexity) {
          throw limitError(
            complexity === Infinity
              ? "the regular expression repeats a group that can match in more than one way, or uses a backreference or a recursion"
              : `the regular expression has complexity ${complexity}, above the limit of ${maxRegexComplexity}`,
            node.path,
          );
        }
      }
    }
    // D66: the length of a like pattern, counted as maxRegexLength counts.
    if (maxLikeLength !== undefined && node.op === "like" && typeof node.operand === "string" && node.operand.length > maxLikeLength) {
      throw limitError(`the like pattern is longer than ${maxLikeLength} characters`, node.path);
    }
  });
}

/**
 * SEC_HIDDEN_FIELDS, D20: fails on the first condition whose path `canRead` does not allow. Inside an
 * elemMatch operand the path is the array path followed by the relative path (D37). The path is the
 * condition's own, so array indexes are numbers (`items[0].secret` is `["items", 0, "secret"]`): a check by
 * field names must skip them. Fails closed: only a `true` result allows the field.
 */
export function assertReadable(filter: Filter, canRead: (path: Path) => boolean): void {
  walk(filter, (node, _depth, prefix) => {
    if (node.type !== "condition") return;
    const path = prefix.length === 0 ? node.path : [...prefix, ...node.path];
    if (canRead(path) !== true) throw new UnQueryError("SEC_HIDDEN_FIELDS", "access", "the filter uses a field that cannot be read", path);
  });
}
