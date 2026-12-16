// Parse options shared by every parser (D20) and the finishing step of a parsed filter.
import type { Path } from "./path.ts";
import type { Codec } from "@ecson/core";
import { UnQueryError } from "./errors.ts";
import type { Filter } from "./model.ts";
import { DEFAULT_MAX_REGEX_COMPLEXITY } from "./regex-complexity.ts";
import { assertReadable, checkLimits } from "./security.ts";

export interface Limits {
  /** Depth of the final model: root 1, each and/or/nor/not adds 1. */
  maxDepth?: number;
  maxConditions?: number;
  maxListLength?: number;
  /** Length of the `source` of a `regex` operand (S20). */
  maxRegexLength?: number;
  /**
   * Complexity of a `regex` operand (D65, see `regexComplexity`): variable repeating quantifiers in sequence, with
   * a repetition of a group that holds an alternation or a variable quantifier, a backreference and a recursion
   * unbounded. On by default (`DEFAULT_MAX_REGEX_COMPLEXITY`, 2); `Infinity` turns it off.
   */
  maxRegexComplexity?: number;
  /** Length of a `like` pattern (D66), as `maxRegexLength` counts: UTF-16 code units. Off by default. */
  maxLikeLength?: number;
}

export interface ParseOptions {
  limits?: Limits;
  /**
   * SEC_HIDDEN_FIELDS (D20): called with the full path of every condition; only `true` allows the field. Array
   * indexes arrive as numbers (`items[0].secret` is `["items", 0, "secret"]`), so a check by field names must skip
   * them, or a hidden `items.secret` would be readable as `items[0].secret`.
   */
  canRead?: (path: Path) => boolean;
  /** Codec for ECSON extension types (D21); defaults to the built-in ECSON types. */
  ecson?: Codec;
}

/** D20: built-in depth cap, checked while parsers descend so hostile input fails before the stack is deep. */
export const BUILTIN_MAX_DEPTH = 256;

/** SEC_LIMITS_FAIL: `depth` is the 1-based level of a node (root counts 1, each logical node adds 1 to its children). */
export function checkDepth(depth: number): void {
  if (depth > BUILTIN_MAX_DEPTH) {
    throw new UnQueryError("SEC_LIMITS_FAIL", "limit", `filter is nested deeper than ${BUILTIN_MAX_DEPTH} levels`);
  }
}

/** M2: the built-in depth cap for a hand-built filter, checked iteratively before any recursive consumer runs. */
export function assertBuiltinDepth(filter: Filter): void {
  checkLimits(filter, { maxDepth: BUILTIN_MAX_DEPTH });
}

/**
 * D65: the regex complexity limit of a consumer of filters (`createMatcher`, the translators), which compiles the
 * patterns or passes them to a data source, so a hand-built filter is checked too. `max` defaults to
 * `DEFAULT_MAX_REGEX_COMPLEXITY`; `Infinity` turns the check off.
 */
export function assertRegexComplexity(filter: Filter, max: number = DEFAULT_MAX_REGEX_COMPLEXITY): void {
  checkLimits(filter, { maxRegexComplexity: max });
}

/**
 * Last step of every parser (D20): the built-in depth cap, then `limits`, then `canRead`, on the
 * final filter. `limits.maxDepth` is the model depth; the built-in cap (256) is the parse nesting guard
 * and always applies, so a larger `maxDepth` has no effect here. `limits.maxRegexComplexity` defaults to
 * `DEFAULT_MAX_REGEX_COMPLEXITY` (D65), also without `limits`.
 */
export function finalizeFilter(filter: Filter, options: ParseOptions | undefined): Filter {
  assertBuiltinDepth(filter);
  checkLimits(filter, { ...options?.limits, maxRegexComplexity: options?.limits?.maxRegexComplexity ?? DEFAULT_MAX_REGEX_COMPLEXITY });
  if (options?.canRead !== undefined) assertReadable(filter, options.canRead);
  return filter;
}
