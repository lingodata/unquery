import { UnQueryError } from "@unquery/core";

function identifierError(message: string): UnQueryError {
  return new UnQueryError("SEC_QUOTE_FIELDS", "translation", message);
}

/**
 * Quotes an SQL identifier (SEC_QUOTE_FIELDS, D26): wrapped in double quotes, `"` doubled.
 * Empty names, NUL and ill-formed UTF-16 cannot be quoted safely and fail.
 */
export function quoteIdentifier(name: string): string {
  if (typeof name !== "string" || name.length === 0) throw identifierError("an SQL identifier must be a non-empty string");
  if (name.includes("\u0000")) throw identifierError("an SQL identifier must not contain NUL");
  if (!name.isWellFormed()) throw identifierError("an SQL identifier must be well-formed Unicode");
  return `"${name.replaceAll('"', '""')}"`;
}

/** `"column"`, or `"alias"."column"` when a table alias is given (D26). */
export function qualifiedColumn(alias: string | undefined, column: string): string {
  return alias === undefined ? quoteIdentifier(column) : `${quoteIdentifier(alias)}.${quoteIdentifier(column)}`;
}

/** Ordered bound parameters; placeholders `$n` start at `firstParam` (SEC_BOUND_PARAMETERS, D26). */
export class ParamList {
  readonly params: unknown[] = [];
  readonly #first: number;

  constructor(firstParam: number) {
    this.#first = firstParam;
  }

  /** Registers `value` and returns its placeholder with an explicit cast, e.g. `$1::text`. */
  add(value: unknown, cast: string): string {
    this.params.push(value);
    return `$${this.#first + this.params.length - 1}::${cast}`;
  }
}
