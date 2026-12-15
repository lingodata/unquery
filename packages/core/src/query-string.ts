// Query string mapping (spec section 4, D19).
import { UnQueryError } from "./errors.ts";
import { parseFieldValue, parseJsonFilter, parseJsonText, type JsonValue } from "./json.ts";
import { and, withCollation, type Filter } from "./model.ts";
import { finalizeFilter, type ParseOptions } from "./options.ts";
import { parsePath, type Path, type PathElement } from "./path.ts";
import { parseSqlFilter, parseSqlTail } from "./sql.ts";

export interface QueryStringOptions extends ParseOptions {
  /** Names of `@` parameters known to the protocol using UnQuery, besides `@q` (QS_CONTROL_UNKNOWN). */
  controls?: readonly string[];
  /** Keys excluded from filtering: neither conditions nor errors (QS_IGNORE_LIST). */
  ignore?: readonly string[];
  /** Fail on unknown `@` parameters instead of only reporting them with `known: false` (S19). */
  strict?: boolean;
}

export interface ControlParameter {
  name: string;
  value: string;
  known: boolean;
}

export interface QueryStringResult {
  filter: Filter;
  controls: ControlParameter[];
}

/** Parses a JSON text when `JSON.parse` accepts it; `undefined` when it does not (null is a valid JSON value). */
function tryJson(text: string): { value: JsonValue } | undefined {
  try {
    return { value: parseJsonText(text) as JsonValue };
  } catch (error) {
    if (error instanceof UnQueryError) throw error; // D31: a number that overflows is an operand error, not "not JSON"
    return undefined;
  }
}

const isRejection = (error: unknown): boolean => error instanceof UnQueryError && error.code === "SQL_REJECT";

function keyPath(key: string): PathElement[] {
  if (key === "") throw new UnQueryError("QS_KEY_PATH", "syntax", "a query string key cannot be empty");
  try {
    return parsePath(key);
  } catch (error) {
    if (error instanceof UnQueryError && error.category === "syntax") {
      throw new UnQueryError("QS_KEY_PATH", "syntax", `the key "${key}" is not a field path: ${error.message}`);
    }
    throw error;
  }
}

/** QS_COLLATE_SHORTCUT: the value prefix that means `case-insensitive`, parallel to the `>10` SQL tail. */
const SHORTCUT = "~";
const SHORTCUT_COLLATION = "case-insensitive";

/** QS_VALUE_ORDER, D19: JSON first (and then it fails on any error, S08), then SQL tail (S12), then string literal. */
function parseValue(path: Path, text: string, options: ParseOptions): Filter {
  // QS_COLLATE_SHORTCUT, D61: `~` before the value puts `case-insensitive` on the conditions the rest of the value
  // gives; a value that names a collation itself (an operator object with @collate, a COLLATE clause) fails inside.
  if (text.startsWith(SHORTCUT)) {
    const filter = parseForm(path, text.slice(SHORTCUT.length), options);
    try {
      return withCollation(filter, SHORTCUT_COLLATION, options.ecson);
    } catch (error) {
      if (error instanceof UnQueryError && error.code === "COLLATION_OPERATORS") throw new UnQueryError("QS_COLLATE_SHORTCUT", "syntax", `~ cannot apply case-insensitive: ${error.message}`, path);
      throw error;
    }
  }
  return parseForm(path, text, options);
}

function parseForm(path: Path, text: string, options: ParseOptions): Filter {
  const json = tryJson(text);
  if (json !== undefined) return parseFieldValue(path, json.value, options);
  try {
    return parseSqlTail(path, text, options);
  } catch (error) {
    if (!isRejection(error)) throw error; // SQL_TYPED_LITERALS and limits are not "not SQL"
  }
  return parseFieldValue(path, text, options);
}

/** QS_Q_FILTER: JSON filter if the text is JSON (errors then fail, as in S08), else SQL filter, else failure. */
function parseQ(text: string, options: ParseOptions): Filter {
  if (tryJson(text) !== undefined) return parseJsonFilter(text, options);
  try {
    return parseSqlFilter(text, options);
  } catch (error) {
    if (!isRejection(error)) throw error;
    throw new UnQueryError("QS_Q_FILTER", "syntax", "the value of @q is neither a JSON filter nor an SQL filter");
  }
}

/** Maps a query string (text with or without a leading `?`, or URLSearchParams) to a filter and its control parameters. */
export function parseQueryString(input: string | URLSearchParams, options: QueryStringOptions = {}): QueryStringResult {
  const params = typeof input === "string" ? new URLSearchParams(input) : input; // QS_DECODE: WHATWG decoding
  const { controls: known = [], ignore = [], strict = false } = options;
  // D20: limits and canRead are checked once, on the combined filter; the sub-parsers get only the codec.
  const parseOptions: ParseOptions = options.ecson === undefined ? {} : { ecson: options.ecson };
  const filters: Filter[] = [];
  const controls: ControlParameter[] = [];
  for (const [key, value] of params) {
    if (key.startsWith("@")) {
      // QS_CONTROL_PREFIX: never a field condition
      const isKnown = key === "@q" || known.includes(key);
      if (!isKnown && strict) throw new UnQueryError("QS_CONTROL_UNKNOWN", "syntax", `unknown control parameter "${key}"`);
      controls.push({ name: key, value, known: isKnown });
      if (key === "@q") filters.push(parseQ(value, parseOptions));
      continue;
    }
    if (ignore.includes(key)) continue; // QS_IGNORE_LIST
    filters.push(parseValue(keyPath(key), value, parseOptions));
  }
  // QS_COMBINE_AND, D07: one filter is itself; several combine with `and` in order; none is and([]).
  const filter = filters.length === 1 ? (filters[0] as Filter) : and(filters);
  return { filter: finalizeFilter(filter, options), controls };
}
