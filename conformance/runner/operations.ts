import { bson } from "@ecson/bson";
import { createCodec, type Codec } from "@ecson/core";
import {
  and,
  condition,
  elementCondition,
  evaluate,
  nor,
  not,
  or,
  parsePath,
  parseJsonFilter,
  parseQueryString,
  parseSqlFilter,
  toModelJson,
  type Filter,
  type JsonValue,
  type Operator,
  type Path,
  type QueryStringOptions,
} from "@unquery/core";
import { toMongoFilter, toMongoQuery } from "@unquery/mongodb";
import { toPostgresWhere, type PostgresOptions } from "@unquery/postgres";
import { fromDescription } from "./describe.ts";

/**
 * An UnQuery operation under test. `run` returns a host value; `expected` turns the case's
 * `expect` into the host value to compare with (default: the host value description language).
 * `codec`: built from the file's `typeSets` (D47, D49), absent when the file declares exactly `references` and `error`.
 */
export interface Operation {
  run(input: unknown, options: unknown, codec?: Codec): unknown;
  expected?(expect: unknown): unknown;
}

/**
 * D47, D49: the codec has exactly the file's `typeSets` (common format, section 1): a file without them
 * runs with the core type set only. `undefined` (no codec, the default of `@ecson/core`) when the
 * file declares exactly `references` and `error`, so the vectors also cover the path without a codec.
 */
export function codecFor(typeSets: readonly string[] | undefined): Codec | undefined {
  const sets = new Set(typeSets);
  if (!sets.has("bson") && sets.has("references") && sets.has("error")) return undefined;
  return createCodec({ types: sets.has("bson") ? [bson] : [], typeSets: { references: sets.has("references"), error: sets.has("error") } });
}

// Model comparison (D06, D22): a parsed filter becomes plain data whose `operand` is the host
// value itself; the expected model has its `operand` written as a host value description.
type Model = { path: (string | number)[]; op: string; operand: unknown; collation?: string } | { and: Model[] } | { or: Model[] } | { nor: Model[] } | { not: Model };

function hostModel(filter: Filter): Model {
  switch (filter.type) {
    case "condition":
      // D37: the elemMatch operand is a filter, compared in the same form.
      // D61: the collation, when the condition names one.
      return {
        path: [...filter.path],
        op: filter.op,
        operand: filter.op === "elemMatch" ? hostModel(filter.operand as Filter) : filter.operand,
        ...(filter.collation === undefined ? {} : { collation: filter.collation }),
      };
    case "not":
      return { not: hostModel(filter.filter) };
    default:
      return { [filter.type]: filter.filters.map(hostModel) } as Model;
  }
}

function expectedModel(expect: unknown): Model {
  const node = expect as Record<string, unknown>;
  for (const key of ["and", "or", "nor"] as const) {
    if (key in node) return { [key]: (node[key] as unknown[]).map(expectedModel) } as Model;
  }
  if ("not" in node) return { not: expectedModel(node.not) };
  const operand = node.op === "elemMatch" ? expectedModel(node.operand) : fromDescription(node.operand);
  return { path: node.path as (string | number)[], op: node.op as string, operand, ...(node.collation === undefined ? {} : { collation: node.collation as string }) };
}

// JSON_OPERANDS_IN_MODEL (D35): the `*Model` operations take the filter as the model (D06) with
// each `operand` written as a host value description, so an operand outside the ECSON model (section
// 4.1, `host` and `toJSON`), which JSON syntax cannot carry, can be tested. `condition()` does not
// check the model; the operation under test must fail.
function describedFilter(description: unknown, codec?: Codec, element = false): Filter {
  const node = description as Record<string, unknown>;
  const builders = { and, or, nor } as const;
  for (const key of ["and", "or", "nor"] as const) {
    if (key in node) return builders[key]((node[key] as unknown[]).map((child) => describedFilter(child, codec, element)));
  }
  if ("not" in node) return not(describedFilter(node.not, codec, element));
  const operand = node.op === "elemMatch" ? describedFilter(node.operand, codec, true) : fromDescription(node.operand);
  return (element ? elementCondition : condition)(node.path as Path, node.op as Operator, operand, codec, node.collation as string | undefined);
}

// Vector options are JSON. `hiddenFields` (dot paths, parsed with parsePath) becomes `canRead`, which
// rejects a path that equals a hidden field or lies below one (SEC_HIDDEN_FIELDS). `canRead` receives array
// indexes as numbers (`items[0].secret` is ["items", 0, "secret"]), so a hidden field without an index is compared
// with the path without its indexes: it hides the field in every element. `codec` (D47) becomes `ecson`.
function parseOptions(options: unknown, codec?: Codec): QueryStringOptions | undefined {
  if (options === undefined) return codec === undefined ? undefined : { ecson: codec };
  const { hiddenFields, ...rest } = options as QueryStringOptions & { hiddenFields?: string[] };
  const ecson = codec === undefined ? {} : { ecson: codec };
  if (hiddenFields === undefined) return { ...rest, ...ecson };
  const hidden = hiddenFields.map((f) => parsePath(f));
  const below = (h: Path, path: Path): boolean => h.length <= path.length && h.every((segment, i) => segment === path[i]);
  const names = (path: Path): Path => path.filter((segment) => typeof segment !== "number");
  const canRead = (path: Path): boolean =>
    !hidden.some((h) => (h.some((segment) => typeof segment === "number") ? below(h, path) : below(h, names(path))));
  return { ...rest, ...ecson, canRead };
}

// D65: `limits.maxRegexComplexity` of the vector options also goes to the consumer (the evaluator, the MongoDB
// translator), which checks hand-built filters; without it, the consumer's default applies.
function regexLimit(options: unknown): { maxRegexComplexity?: number } {
  const max = (options as { limits?: { maxRegexComplexity?: number } } | undefined)?.limits?.maxRegexComplexity;
  return max === undefined ? {} : { maxRegexComplexity: max };
}

/** Operations keyed by the vector `op`. Later tasks register more. */
export const operations: Record<string, Operation> = {
  parsePath: { run: (input) => parsePath(input as string) },
  parseJson: {
    run: (input, options, codec) => hostModel(parseJsonFilter(input as string | Record<string, JsonValue>, parseOptions(options, codec))),
    expected: expectedModel,
  },
  parseSql: { run: (input, options, codec) => hostModel(parseSqlFilter(input as string, parseOptions(options, codec))), expected: expectedModel },
  parseQueryString: {
    run: (input, options, codec) => {
      const { filter, controls } = parseQueryString(input as string, parseOptions(options, codec));
      return { filter: hostModel(filter), controls };
    },
    expected: (expect) => {
      const { filter, controls } = expect as { filter: unknown; controls: unknown };
      return { filter: expectedModel(filter), controls };
    },
  },
  // One document per case: `input` is { filter (JSON syntax), doc (host value description) }.
  evaluate: {
    run: (input, options, codec) => {
      const { filter, doc } = input as { filter: string | Record<string, JsonValue>; doc: unknown };
      return evaluate(parseJsonFilter(filter, parseOptions(options, codec)), fromDescription(doc), { ecson: codec, ...regexLimit(options) });
    },
    expected: (expect) => expect,
  },
  // `input` is { filter (model with described operands), doc (host value description) }.
  evaluateModel: {
    run: (input, options, codec) => {
      const { filter, doc } = input as { filter: unknown; doc: unknown };
      return evaluate(describedFilter(filter, codec), fromDescription(doc), { ecson: codec, ...regexLimit(options) });
    },
    expected: (expect) => expect,
  },
  // Translator outputs are plain JSON (canonical Extended JSON v2), compared as is (common format, section 3).
  // The file's codec goes to the parser and to the translator (D47, D51), as to the evaluator.
  translateMongo: {
    run: (input, options, codec) => toMongoFilter(parseJsonFilter(input as string | Record<string, JsonValue>, parseOptions(options, codec)), { ecson: codec, ...regexLimit(options) }),
    expected: (expect) => expect,
  },
  translateMongoModel: {
    run: (input, options, codec) => toMongoFilter(describedFilter(input, codec), { ecson: codec, ...regexLimit(options) }),
    expected: (expect) => expect,
  },
  // D63: `{ filter, collation }`, the filter document and the query's collation option, plain JSON.
  translateMongoQuery: {
    run: (input, options, codec) =>
      toMongoQuery(parseJsonFilter(input as string | Record<string, JsonValue>, parseOptions(options, codec)), { ecson: codec, ...regexLimit(options) }),
    expected: (expect) => expect,
  },
  // `options` are the translator's (`fields`, `tableAlias`, ...); the file's codec goes to the parser and to the
  // translator (D47, D55). Output `{ text, params }`, plain JSON.
  translatePostgres: {
    run: (input, options, codec) =>
      toPostgresWhere(parseJsonFilter(input as string | Record<string, JsonValue>, parseOptions(undefined, codec)), { ...(options as PostgresOptions | undefined), ecson: codec }),
    expected: (expect) => expect,
  },
  translatePostgresModel: {
    run: (input, options, codec) => toPostgresWhere(describedFilter(input, codec), { ...(options as PostgresOptions | undefined), ecson: codec }),
    expected: (expect) => expect,
  },
  // `input` is the model with described operands; `expect` is the JSON form of the model (D06), plain JSON.
  toModelJson: { run: (input, _options, codec) => toModelJson(describedFilter(input, codec), codec), expected: (expect) => expect },
};
