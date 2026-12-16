// Parse options shared by every parser (D20) and the finishing step of a parsed filter.
import type { Path } from "./path.ts";
import type { Codec } from "@ecson/core";
import { UnQueryError } from "./errors.ts";
import type { Filter } from "./model.ts";
import { assertReadable, checkLimits } from "./security.ts";

export interface Limits {
  /** Depth of the final model: root 1, each and/or/nor/not adds 1. */
  maxDepth?: number;
  maxConditions?: number;
  maxListLength?: number;
  maxRegexLength?: number;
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
 * Last step of every parser (D20): the built-in depth cap, then `limits`, then `canRead`, on the
 * final filter. `limits.maxDepth` is the model depth; the built-in cap (256) is the parse nesting guard
 * and always applies, so a larger `maxDepth` has no effect here.
 */
export function finalizeFilter(filter: Filter, options: ParseOptions | undefined): Filter {
  assertBuiltinDepth(filter);
  if (options?.limits !== undefined) checkLimits(filter, options.limits);
  if (options?.canRead !== undefined) assertReadable(filter, options.canRead);
  return filter;
}
