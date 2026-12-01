import { bson } from "@ecson/bson";
import { createCodec, type Codec } from "@ecson/core";
import { references } from "@ecson/references";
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
import { toMongoFilter } from "@unquery/mongodb";
import { toNotionFilter, type NotionOptions } from "@unquery/notion";
import { toPostgresWhere, type PostgresOptions } from "@unquery/postgres";
import { fromDescription } from "./describe.ts";

/**
 * An UnQuery operation under test. `run` returns a host value; `expected` turns the case's
 * `expect` into the host value to compare with (default: the host value description language).
 * `codec`: built from the file's `typeSets` (D47), absent when the file declares none.
 */
export interface Operation {
  run(input: unknown, options: unknown, codec?: Codec): unknown;
  expected?(expect: unknown): unknown;
}

const TYPE_SETS = { bson, references } as const;

/** D47: the codec with the file's `typeSets`; `undefined` without them (a file with another set is skipped). */
export function codecFor(typeSets: readonly string[] | undefined): Codec | undefined {
  const sets = (typeSets ?? []).filter((s): s is keyof typeof TYPE_SETS => Object.hasOwn(TYPE_SETS, s));
  return sets.length === 0 ? undefined : createCodec({ types: sets.map((s) => TYPE_SETS[s]) });
}

// Model comparison (D06, D22): a parsed filter becomes plain data whose `operand` is the host
// value itself; the expected model has its `operand` written as a host value description.
type Model = { path: (string | number)[]; op: string; operand: unknown } | { and: Model[] } | { or: Model[] } | { nor: Model[] } | { not: Model };

function hostModel(filter: Filter): Model {
  switch (filter.type) {
    case "condition":
      // D37: the elemMatch operand is a filter, compared in the same form.
      return { path: [...filter.path], op: filter.op, operand: filter.op === "elemMatch" ? hostModel(filter.operand as Filter) : filter.operand };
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
  return { path: node.path as (string | number)[], op: node.op as string, operand };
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
  return (element ? elementCondition : condition)(node.path as Path, node.op as Operator, operand, codec);
}

// Vector options are JSON. `hiddenFields` (dot paths, parsed with parsePath) becomes `canRead`, which
// rejects a path that equals a hidden field or lies below one (SEC_HIDDEN_FIELDS). `codec` (D47)
// becomes `ecson`.
function parseOptions(options: unknown, codec?: Codec): QueryStringOptions | undefined {
  if (options === undefined) return codec === undefined ? undefined : { ecson: codec };
  const { hiddenFields, ...rest } = options as QueryStringOptions & { hiddenFields?: string[] };
  const ecson = codec === undefined ? {} : { ecson: codec };
  if (hiddenFields === undefined) return { ...rest, ...ecson };
  const hidden = hiddenFields.map((f) => parsePath(f));
  const canRead = (path: Path): boolean => !hidden.some((h) => h.length <= path.length && h.every((segment, i) => segment === path[i]));
  return { ...rest, ...ecson, canRead };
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
      return evaluate(parseJsonFilter(filter, parseOptions(options, codec)), fromDescription(doc), { ecson: codec });
    },
    expected: (expect) => expect,
  },
  // The translators' `expect` is plain JSON, compared as is (common format, section 3).
  translateMongo: {
    run: (input, options) => toMongoFilter(parseJsonFilter(input as string | Record<string, JsonValue>, parseOptions(options))),
    expected: (expect) => expect,
  },
  translatePostgres: {
    run: (input, options) => toPostgresWhere(parseJsonFilter(input as string | Record<string, JsonValue>), options as PostgresOptions | undefined),
    expected: (expect) => expect,
  },
  // `undefined` (the filter matches every page) is written as `null` in `expect`.
  translateNotion: {
    run: (input, options) => toNotionFilter(parseJsonFilter(input as string | Record<string, JsonValue>), options as NotionOptions) ?? null,
    expected: (expect) => expect,
  },
  // `input` is { filter (model with described operands), doc (host value description) }.
  evaluateModel: {
    run: (input, _options, codec) => {
      const { filter, doc } = input as { filter: unknown; doc: unknown };
      return evaluate(describedFilter(filter, codec), fromDescription(doc), { ecson: codec });
    },
    expected: (expect) => expect,
  },
  // `input` is the model with described operands; `expect` is the JSON form of the model (D06), plain JSON.
  toModelJson: { run: (input, _options, codec) => toModelJson(describedFilter(input, codec), codec), expected: (expect) => expect },
  translateMongoModel: { run: (input) => toMongoFilter(describedFilter(input)), expected: (expect) => expect },
  translatePostgresModel: {
    run: (input, options) => toPostgresWhere(describedFilter(input), options as PostgresOptions | undefined),
    expected: (expect) => expect,
  },
  translateNotionModel: {
    run: (input, options) => toNotionFilter(describedFilter(input), options as NotionOptions) ?? null,
    expected: (expect) => expect,
  },
};
