import assert from "node:assert/strict";
import { test } from "node:test";
import { OpaqueTemporal } from "@ecson/core";
import { and, condition, evaluate, nor, not, or, parseJsonFilter, UnQueryError } from "@unquery/core";
import type { Filter, JsonValue } from "@unquery/core";
import { assertCode } from "../../core/test/helpers.ts";
import { conformance, NOTION_VERSION, supportedOperators, toNotionFilter } from "@unquery/notion";
import type { NotionFilter, NotionPropertyType } from "@unquery/notion";

const props = { Name: "title", Price: "number", Done: "checkbox", Tags: "multi_select", Stage: "status", "Total.value": "number" } as const;
const n = (input: Record<string, JsonValue>) => toNotionFilter(parseJsonFilter(input), { properties: props });

test("title eq", () => assert.deepEqual(n({ Name: "Ana" }), { property: "Name", title: { equals: "Ana" } }));

test("ne adds is_empty", () =>
  assert.deepEqual(n({ Name: { "@ne": "Ana" } }), {
    or: [{ property: "Name", title: { does_not_equal: "Ana" } }, { property: "Name", title: { is_empty: true } }],
  }));

test("eq null is is_empty, ne null is is_not_empty", () => {
  assert.deepEqual(n({ Name: null }), { property: "Name", title: { is_empty: true } });
  assert.deepEqual(n({ Price: { "@ne": null } }), { property: "Price", number: { is_not_empty: true } });
});

test("number range and its complement", () =>
  assert.deepEqual(n({ "@not": { Price: { "@gt": 10 } } }), {
    or: [{ property: "Price", number: { less_than_or_equal_to: 10 } }, { property: "Price", number: { is_empty: true } }],
  }));

test("number ranges, -0, NaN and Infinity", () => {
  assert.deepEqual(n({ Price: { "@gt": 1 } }), { property: "Price", number: { greater_than: 1 } });
  assert.deepEqual(n({ Price: { "@gte": 1 } }), { property: "Price", number: { greater_than_or_equal_to: 1 } });
  assert.deepEqual(n({ Price: { "@lt": 1 } }), { property: "Price", number: { less_than: 1 } });
  assert.deepEqual(n({ Price: { "@lte": 1.5 } }), { property: "Price", number: { less_than_or_equal_to: 1.5 } });
  assert.deepEqual(n({ "@not": { Price: { "@lt": 1 } } }), {
    or: [{ property: "Price", number: { greater_than_or_equal_to: 1 } }, { property: "Price", number: { is_empty: true } }],
  });
  const p = (op: "eq" | "gt", value: number) => toNotionFilter(condition(["Price"], op, value), { properties: props });
  assert.ok(Object.is((p("eq", -0) as { number: { equals: number } }).number.equals, 0));
  assertCode(() => p("eq", NaN), "NO_COERCION", "translation");
  assertCode(() => p("eq", Infinity), "NO_COERCION", "translation");
  assertCode(() => p("gt", -Infinity), "NO_COERCION", "translation");
});

test("checkbox never empty", () => {
  assert.deepEqual(n({ Done: { "@ne": true } }), { property: "Done", checkbox: { equals: false } });
  assert.deepEqual(n({ Done: false }), { property: "Done", checkbox: { equals: false } });
  assert.equal(n({ Done: { "@ne": null } }), undefined);
  assert.deepEqual(n({ Done: null }), { and: [{ property: "Done", checkbox: { equals: true } }, { property: "Done", checkbox: { equals: false } }] });
});

test("multi_select all and in", () => {
  assert.deepEqual(n({ Tags: "a" }), { property: "Tags", multi_select: { contains: "a" } });
  assert.deepEqual(n({ Tags: { "@all": ["a", "b"] } }), {
    and: [{ property: "Tags", multi_select: { contains: "a" } }, { property: "Tags", multi_select: { contains: "b" } }],
  });
  assert.deepEqual(n({ Tags: { "@in": ["a", "b"] } }), {
    or: [{ property: "Tags", multi_select: { contains: "a" } }, { property: "Tags", multi_select: { contains: "b" } }],
  });
  assert.deepEqual(n({ Tags: { "@nin": ["a", "b"] } }), {
    and: [
      { or: [{ property: "Tags", multi_select: { does_not_contain: "a" } }, { property: "Tags", multi_select: { is_empty: true } }] },
      { or: [{ property: "Tags", multi_select: { does_not_contain: "b" } }, { property: "Tags", multi_select: { is_empty: true } }] },
    ],
  });
  // An empty multi_select is [], never null: eq null is FALSE, ne null is TRUE.
  assert.deepEqual(n({ Tags: null }), {
    and: [{ property: "Tags", multi_select: { is_empty: true } }, { property: "Tags", multi_select: { is_not_empty: true } }],
  });
  assert.equal(n({ Tags: { "@ne": null } }), undefined);
  // all applies to multi_select only (S18); elsewhere it is FALSE.
  assert.deepEqual(n({ "@or": [{ Name: { "@all": ["a"] } }, { Price: 1 }] }), { property: "Price", number: { equals: 1 } });
  assert.deepEqual(n({ "@or": [{ Tags: { "@all": ["a", null] } }, { Price: 1 }] }), { property: "Price", number: { equals: 1 } });
});

test("in, nin with null and empty lists", () => {
  assert.deepEqual(n({ Name: { "@in": ["a", null] } }), {
    or: [{ property: "Name", title: { equals: "a" } }, { property: "Name", title: { is_empty: true } }],
  });
  assert.deepEqual(n({ Name: { "@nin": ["a", null] } }), {
    and: [
      { or: [{ property: "Name", title: { does_not_equal: "a" } }, { property: "Name", title: { is_empty: true } }] },
      { property: "Name", title: { is_not_empty: true } },
    ],
  });
  // Empty lists come only from the model (JSON_EMPTY_LISTS rejects them in the JSON syntax).
  const m = (f: Filter) => toNotionFilter(f, { properties: props });
  assert.deepEqual(m(condition(["Name"], "in", [])), { and: [{ property: "Name", title: { is_empty: true } }, { property: "Name", title: { is_not_empty: true } }] });
  assert.equal(m(condition(["Name"], "nin", [])), undefined);
});

test("De Morgan over and", () =>
  assert.deepEqual(n({ "@not": { Name: "a", Price: 1 } }), {
    or: [
      { property: "Name", title: { does_not_equal: "a" } },
      { property: "Name", title: { is_empty: true } },
      { property: "Price", number: { does_not_equal: 1 } },
      { property: "Price", number: { is_empty: true } },
    ],
  }));

test("nor and double negation", () => {
  assert.deepEqual(n({ "@nor": [{ Done: true }, { Stage: "x" }] }), {
    and: [
      { property: "Done", checkbox: { equals: false } },
      { or: [{ property: "Stage", status: { does_not_equal: "x" } }, { property: "Stage", status: { is_empty: true } }] },
    ],
  });
  assert.deepEqual(toNotionFilter(not(not(condition(["Name"], "eq", "a"))), { properties: props }), { property: "Name", title: { equals: "a" } });
  assert.deepEqual(toNotionFilter(not(nor([condition(["Done"], "eq", true)])), { properties: props }), { property: "Done", checkbox: { equals: true } });
});

test("exists true matches everything", () => assert.equal(n({ Name: { "@exists": true } }), undefined));

test("exists false is a contradiction", () =>
  assert.deepEqual(n({ Name: { "@exists": false } }), {
    and: [{ property: "Name", title: { is_empty: true } }, { property: "Name", title: { is_not_empty: true } }],
  }));

test("type mismatch folds to FALSE inside or", () =>
  assert.deepEqual(n({ "@or": [{ Price: "x" }, { Name: "Ana" }] }), { property: "Name", title: { equals: "Ana" } }));

test("type mismatch complement is TRUE", () => {
  assert.equal(n({ Price: { "@ne": "x" } }), undefined);
  assert.deepEqual(n({ Price: { "@ne": "x" }, Name: "a" }), { property: "Name", title: { equals: "a" } });
  assert.deepEqual(n({ Name: { "@gt": 1 } }), { and: [{ property: "Name", title: { is_empty: true } }, { property: "Name", title: { is_not_empty: true } }] });
  assert.deepEqual(n({ Done: { "@gt": 1 } }), { and: [{ property: "Done", checkbox: { equals: true } }, { property: "Done", checkbox: { equals: false } }] });
  const p = (operand: unknown) => toNotionFilter(condition(["Price"], "ne", operand), { properties: props });
  assert.equal(p(5n), undefined);
  assert.equal(p(new Date(0)), undefined);
});

test("quoted property name with dot", () => assert.deepEqual(n({ '"Total.value"': 1 }), { property: "Total.value", number: { equals: 1 } }));

test("nested path fails", () => {
  assertCode(() => n({ "Name.first": "a" }), "PATH_DOT_NOTATION", "translation");
});

test("unmapped property fails", () => {
  assertCode(() => n({ Other: "a" }), "OPS_UNSUPPORTED_FAIL", "translation");
  // Even where the condition would fold to a constant.
  assertCode(() => n({ Other: { "@exists": true } }), "OPS_UNSUPPORTED_FAIL", "translation");
  assertCode(() => n({ toString: "a" }), "OPS_UNSUPPORTED_FAIL", "translation");
  const people = { properties: { Owner: "people" as NotionPropertyType } };
  assertCode(() => toNotionFilter(condition(["Owner"], "eq", "a"), people), "OPS_UNSUPPORTED_FAIL", "translation");
});

test("empty string on text fails", () => {
  assertCode(() => n({ Name: "" }), "NO_COERCION", "translation");
  assertCode(() => n({ Stage: { "@ne": "" } }), "NO_COERCION", "translation");
  assertCode(() => n({ Tags: { "@in": ["a", ""] } }), "NO_COERCION", "translation");
});

test("array and object operands fail", () => {
  assertCode(() => n({ Name: ["a"] }), "NO_COERCION", "translation");
  assertCode(() => n({ Name: { "@eq": {} } }), "NO_COERCION", "translation");
  assertCode(() => n({ Price: { "@in": [1, [2]] } }), "NO_COERCION", "translation");
  assertCode(() => n({ Tags: { "@all": [["a"]] } }), "NO_COERCION", "translation");
  assertCode(() => n({ Name: { "@all": [{ a: 1 }] } }), "NO_COERCION", "translation");
});

test("string ranges and multi_select ranges fail", () => {
  assertCode(() => n({ Name: { "@gt": "a" } }), "OPS_UNSUPPORTED_FAIL", "translation");
  assertCode(() => n({ Stage: { "@lte": "a" } }), "OPS_UNSUPPORTED_FAIL", "translation");
  assertCode(() => n({ Tags: { "@lt": "a" } }), "OPS_UNSUPPORTED_FAIL", "translation");
});

test("like fails", () => {
  assertCode(() => n({ Name: { "@like": "A%" } }), "OPS_UNSUPPORTED_FAIL");
});

test("size fails", () => {
  assertCode(() => n({ Tags: { "@size": 1 } }), "OPS_UNSUPPORTED_FAIL", "unsupported");
});

test("depth above two fails", () => {
  assertCode(() => n({ "@or": [{ "@and": [{ "@or": [{ Name: "a" }, { Price: 1 }] }, { Price: 2 }] }, { Price: 3 }] }), "SEC_LIMITS_FAIL", "translation");
});

test("depth two is accepted", () =>
  assert.deepEqual(n({ "@or": [{ Name: "a", Price: 1 }, { Price: 3 }] }), {
    or: [{ and: [{ property: "Name", title: { equals: "a" } }, { property: "Price", number: { equals: 1 } }] }, { property: "Price", number: { equals: 3 } }],
  }));

test("complements count toward depth", () => {
  assertCode(() => n({ "@or": [{ Name: { "@ne": "a" }, Price: 1 }, { Price: 3 }] }), "SEC_LIMITS_FAIL", "translation");
});

test("same-type compounds are flattened", () => {
  assert.deepEqual(n({ "@and": [{ Name: "a", Price: 1 }, { Done: true }] }), {
    and: [{ property: "Name", title: { equals: "a" } }, { property: "Price", number: { equals: 1 } }, { property: "Done", checkbox: { equals: true } }],
  });
  assert.deepEqual(n({ "@or": [{ "@or": [{ Name: "a" }, { Name: "b" }] }, { "@or": [{ Price: 1 }] }] }), {
    or: [{ property: "Name", title: { equals: "a" } }, { property: "Name", title: { equals: "b" } }, { property: "Price", number: { equals: 1 } }],
  });
  // A three-level tree that flattens to two levels is accepted.
  assert.deepEqual(n({ "@and": [{ "@and": [{ "@or": [{ Name: "a" }, { Name: "b" }] }] }, { Price: 1 }] }), {
    and: [{ or: [{ property: "Name", title: { equals: "a" } }, { property: "Name", title: { equals: "b" } }] }, { property: "Price", number: { equals: 1 } }],
  });
});

test("select and status", () => {
  const p = { properties: { Kind: "select", Stage: "status" } } as const;
  assert.deepEqual(toNotionFilter(condition(["Kind"], "eq", "x"), p), { property: "Kind", select: { equals: "x" } });
  assert.deepEqual(toNotionFilter(condition(["Stage"], "ne", "Done"), p), {
    or: [{ property: "Stage", status: { does_not_equal: "Done" } }, { property: "Stage", status: { is_empty: true } }],
  });
  assertCode(() => toNotionFilter(condition(["Kind"], "eq", ""), p), "NO_COERCION", "translation");
});

test("other text-like properties", () => {
  const p = { properties: { R: "rich_text", U: "url", E: "email", P: "phone_number" } } as const;
  for (const name of ["R", "U", "E", "P"] as const) {
    const type = p.properties[name];
    assert.deepEqual(toNotionFilter(condition([name], "eq", "x"), p), { property: name, [type]: { equals: "x" } });
    assert.deepEqual(toNotionFilter(condition([name], "eq", null), p), { property: name, [type]: { is_empty: true } });
  }
});

const PD = (text: string) => new OpaqueTemporal("PlainDate", text);
const dateProps = { properties: { Due: "date", Created: "created_time", Edited: "last_edited_time" } } as const;
const d = (filter: Filter) => toNotionFilter(filter, dateProps);

test("date property takes $plaindate only", () => {
  assert.deepEqual(n2({ Due: { $plaindate: "2024-01-15" } }), { property: "Due", date: { equals: "2024-01-15" } });
  assert.deepEqual(d(condition(["Due"], "ne", PD("2024-01-15"))), {
    or: [
      { property: "Due", date: { before: "2024-01-15" } },
      { property: "Due", date: { after: "2024-01-15" } },
      { property: "Due", date: { is_empty: true } },
    ],
  });
  assert.deepEqual(d(condition(["Due"], "gt", PD("2024-01-15"))), { property: "Due", date: { after: "2024-01-15" } });
  assert.deepEqual(d(condition(["Due"], "gte", PD("2024-01-15"))), { property: "Due", date: { on_or_after: "2024-01-15" } });
  assert.deepEqual(d(condition(["Due"], "lt", PD("2024-01-15"))), { property: "Due", date: { before: "2024-01-15" } });
  assert.deepEqual(d(condition(["Due"], "lte", PD("2024-01-15"))), { property: "Due", date: { on_or_before: "2024-01-15" } });
  assert.deepEqual(d(not(condition(["Due"], "gt", PD("2024-01-15")))), {
    or: [{ property: "Due", date: { on_or_before: "2024-01-15" } }, { property: "Due", date: { is_empty: true } }],
  });
  // JSON-typed mismatch folds; other typed ECSON operands fail (NO_COERCION, never approximated).
  assert.equal(d(condition(["Due"], "ne", "2024-01-15")), undefined);
  assertCode(() => d(condition(["Due"], "eq", new Date(0))), "NO_COERCION", "translation");
  assertCode(() => d(condition(["Due"], "gt", 5n)), "NO_COERCION", "translation");
  assertCode(() => d(condition(["Due"], "eq", new OpaqueTemporal("PlainDateTime", "2024-01-15T00:00:00"))), "NO_COERCION", "translation");
  assertCode(() => d(condition(["Due"], "eq", PD("+010000-01-01"))), "NO_COERCION", "translation");
  assertCode(() => d(condition(["Due"], "eq", PD("2024-01-15[u-ca=hebrew]"))), "NO_COERCION", "translation");
});

function n2(input: Record<string, JsonValue>): NotionFilter | undefined {
  return toNotionFilter(parseJsonFilter(input), dateProps);
}

test("timestamps take Date only", () => {
  const at = new Date("2024-01-15T10:00:00Z");
  const iso = "2024-01-15T10:00:00.000Z";
  assert.deepEqual(d(condition(["Created"], "eq", at)), { timestamp: "created_time", created_time: { equals: iso } });
  assert.deepEqual(n2({ Edited: { "@gt": { $date: iso } } }), { timestamp: "last_edited_time", last_edited_time: { after: iso } });
  assert.deepEqual(d(condition(["Created"], "ne", at)), {
    or: [
      { timestamp: "created_time", created_time: { before: iso } },
      { timestamp: "created_time", created_time: { after: iso } },
    ],
  });
  // Never empty: a range complement is a plain flip.
  assert.deepEqual(d(not(condition(["Created"], "gte", at))), { timestamp: "created_time", created_time: { before: iso } });
  assert.deepEqual(d(condition(["Created"], "eq", null)), {
    and: [
      { timestamp: "created_time", created_time: { before: "1970-01-01T00:00:00.000Z" } },
      { timestamp: "created_time", created_time: { after: "1970-01-01T00:00:00.000Z" } },
    ],
  });
  assert.equal(d(condition(["Created"], "exists", true)), undefined);
  assertCode(() => d(condition(["Created"], "eq", PD("2024-01-15"))), "NO_COERCION", "translation");
  assertCode(() => d(condition(["Created"], "eq", new Date(Number.NaN))), "NO_COERCION", "translation");
  assertCode(() => d(condition(["Created"], "eq", new Date("+010000-01-01T00:00:00Z"))), "NO_COERCION", "translation");
  assertCode(() => d(condition(["Edited"], "lt", new OpaqueTemporal("Instant", "2024-01-15T10:00:00Z"))), "NO_COERCION", "translation");
});

test("FALSE without conditions uses the first mapped property; TRUE is undefined", () => {
  assert.deepEqual(toNotionFilter(or([]), { properties: props }), {
    and: [{ property: "Name", title: { is_empty: true } }, { property: "Name", title: { is_not_empty: true } }],
  });
  assert.equal(toNotionFilter(and([]), { properties: props }), undefined);
  assert.equal(toNotionFilter(nor([]), { properties: props }), undefined);
  assertCode(() => toNotionFilter(or([]), { properties: {} }), "OPS_CORE", "translation");
});

test("contradiction uses the first property of the filter", () =>
  assert.deepEqual(n({ "@or": [{ Done: null }, { Name: { "@exists": false } }] }), {
    and: [{ property: "Done", checkbox: { equals: true } }, { property: "Done", checkbox: { equals: false } }],
  }));

test("exports", () => {
  assert.equal(NOTION_VERSION, "2026-03-11");
  assert.deepEqual([...supportedOperators].sort(), ["all", "eq", "exists", "gt", "gte", "in", "lt", "lte", "ne", "nin"]);
  assert.equal(conformance.translator, "notion");
  assert.equal(conformance.level, null); // no `like`: Core is not met (OPS_CORE)
  assert.deepEqual(conformance.sets, []);
  assert.deepEqual(conformance.missing, ["like", "size", "elemMatch"]);
  assert.deepEqual([...conformance.operators].sort(), [...supportedOperators].sort());
  assert.ok(Object.isFrozen(conformance));
});

test("errors are UnQueryError with the condition path", () => {
  try {
    n({ Other: 1 });
    assert.fail("expected an error");
  } catch (error) {
    assert.ok(error instanceof UnQueryError);
    assert.deepEqual(error.path, ["Other"]);
  }
});

// ---- model-level property test: complements do not depend on S16 ----

// Tiny interpreter of the documented Notion semantics over UnQuery documents (document
// convention, D27). `emptyNegatives` is the unknown answer of does_not_* on an empty property.
const CONDITIONS: Readonly<Record<string, readonly string[]>> = {
  text: ["equals", "does_not_equal", "is_empty", "is_not_empty"],
  number: ["equals", "does_not_equal", "greater_than", "greater_than_or_equal_to", "less_than", "less_than_or_equal_to", "is_empty", "is_not_empty"],
  checkbox: ["equals", "does_not_equal"],
  select: ["equals", "does_not_equal", "is_empty", "is_not_empty"],
  multi_select: ["contains", "does_not_contain", "is_empty", "is_not_empty"],
  date: ["equals", "before", "after", "on_or_before", "on_or_after", "is_empty", "is_not_empty"],
};
const FAMILY: Readonly<Record<string, string>> = {
  title: "text",
  rich_text: "text",
  url: "text",
  email: "text",
  phone_number: "text",
  number: "number",
  checkbox: "checkbox",
  select: "select",
  status: "select",
  multi_select: "multi_select",
  date: "date",
  created_time: "date",
  last_edited_time: "date",
};

function compareKeys(value: unknown, operand: unknown): number {
  const key = (v: unknown): number | string => {
    if (v instanceof Date) return v.getTime();
    if (v instanceof OpaqueTemporal) return v.value;
    if (typeof v === "string" && /T/.test(v)) return new Date(v).getTime();
    return v as number | string;
  };
  const a = key(value);
  const b = key(operand);
  return a < b ? -1 : a > b ? 1 : 0;
}

function interpret(filter: NotionFilter, doc: Record<string, unknown>, map: Readonly<Record<string, string>>, emptyNegatives: boolean): boolean {
  if (Array.isArray(filter.and)) return (filter.and as NotionFilter[]).every((f) => interpret(f, doc, map, emptyNegatives));
  if (Array.isArray(filter.or)) return (filter.or as NotionFilter[]).some((f) => interpret(f, doc, map, emptyNegatives));
  let name: string;
  let type: string;
  if (typeof filter.timestamp === "string") {
    type = filter.timestamp;
    assert.ok(type === "created_time" || type === "last_edited_time");
    assert.ok(!("property" in filter));
    name = Object.keys(map).find((k) => map[k] === type) as string;
  } else {
    name = filter.property as string;
    type = map[name] as string;
    assert.ok(type !== undefined && type !== "created_time" && type !== "last_edited_time", `bad property ${name}`);
  }
  const body = filter[type] as Record<string, unknown>;
  const keys = Object.keys(filter).sort();
  assert.deepEqual(keys, [typeof filter.timestamp === "string" ? "timestamp" : "property", type].sort());
  const entries = Object.entries(body);
  assert.equal(entries.length, 1, "one condition per filter object");
  const [cond, operand] = entries[0] as [string, unknown];
  const family = FAMILY[type] as string;
  assert.ok((CONDITIONS[family] as readonly string[]).includes(cond), `${cond} is not a ${type} condition`);
  const value = doc[name];
  const empty = value === null || (Array.isArray(value) && value.length === 0);
  if (cond === "is_empty" || cond === "is_not_empty") {
    assert.equal(operand, true);
    return cond === "is_empty" ? empty : !empty;
  }
  if (family === "multi_select") {
    assert.equal(typeof operand, "string");
    const has = (value as string[]).includes(operand as string);
    return cond === "contains" ? has : empty ? emptyNegatives : !has;
  }
  if (family === "checkbox") return cond === "equals" ? value === operand : value !== operand;
  if (family === "text" || family === "select") assert.equal(typeof operand, "string");
  if (family === "number") assert.equal(typeof operand, "number");
  if (family === "date") assert.equal(typeof operand, "string");
  if (cond === "does_not_equal") return empty ? emptyNegatives : compareKeys(value, operand) !== 0;
  if (empty) return false;
  const order = compareKeys(value, operand);
  switch (cond) {
    case "equals":
      return order === 0;
    case "greater_than":
    case "after":
      return order > 0;
    case "greater_than_or_equal_to":
    case "on_or_after":
      return order >= 0;
    case "less_than":
    case "before":
      return order < 0;
    case "less_than_or_equal_to":
    case "on_or_before":
      return order <= 0;
    default:
      throw new Error(`unknown condition ${cond}`);
  }
}

const MODEL_MAP = {
  T: "title",
  R: "rich_text",
  S: "select",
  St: "status",
  N: "number",
  C: "checkbox",
  M: "multi_select",
  D: "date",
  CT: "created_time",
  LT: "last_edited_time",
} as const;

const T1 = new Date("2024-01-01T00:00:00.000Z");
const T2 = new Date("2024-01-02T00:00:00.000Z");
const T3 = new Date("2024-01-03T00:00:00.000Z");
const DOMAINS: Readonly<Record<keyof typeof MODEL_MAP, readonly unknown[]>> = {
  T: [null, "a", "b", "A"],
  R: [null, "a", "b"],
  S: [null, "a", "b"],
  St: [null, "a", "b"],
  N: [null, 0, 1, 2, -1.5],
  C: [true, false],
  M: [[], ["a"], ["b"], ["a", "b"], ["c"]],
  D: [null, PD("2024-01-01"), PD("2024-01-02"), PD("2024-01-03")],
  CT: [T1, T2, T3],
  LT: [T1, T2, T3],
};

// Seeded PRNG (mulberry32), so the sample is reproducible.
function prng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleDocs(count: number): Record<string, unknown>[] {
  const random = prng(42);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
  const docs: Record<string, unknown>[] = [];
  // Corner documents: every property at each index of its domain.
  for (let i = 0; i < 5; i++) {
    const doc: Record<string, unknown> = {};
    for (const [k, values] of Object.entries(DOMAINS)) doc[k] = values[i % values.length];
    docs.push(doc);
  }
  for (let i = 0; i < count; i++) {
    const doc: Record<string, unknown> = {};
    for (const [k, values] of Object.entries(DOMAINS)) doc[k] = pick(values);
    docs.push(doc);
  }
  return docs;
}

function leaves(): Filter[] {
  const out: Filter[] = [];
  const c = (path: string, op: Parameters<typeof condition>[1], operand: unknown) => out.push(condition([path], op, operand));
  const ops = ["eq", "ne"] as const;
  const ranges = ["gt", "gte", "lt", "lte"] as const;
  for (const p of ["T", "R", "S", "St"]) {
    for (const op of ops) for (const v of ["a", "A", null, 1, true]) c(p, op, v);
    c(p, "in", ["a", null]);
    c(p, "nin", ["a", "b"]);
    c(p, "nin", ["a", null]);
    c(p, "all", ["a"]);
    for (const op of ranges) c(p, op, 1);
  }
  for (const op of ops) for (const v of [0, 1, -1.5, null, "1", false, 5n]) c("N", op, v);
  for (const op of ranges) for (const v of [0, 1, "1"]) c("N", op, v);
  c("N", "in", [0, 2]);
  c("N", "nin", [0, null]);
  for (const op of ops) for (const v of [true, false, null, 1]) c("C", op, v);
  c("C", "in", [true]);
  c("C", "nin", [true, null]);
  for (const op of ranges) c("C", op, 1);
  for (const op of ops) for (const v of ["a", "c", null, 1]) c("M", op, v);
  c("M", "in", ["a", "c"]);
  c("M", "nin", ["a", "b"]);
  c("M", "all", ["a", "b"]);
  c("M", "all", ["a"]);
  c("M", "all", ["a", null]);
  c("M", "all", ["a", 1]);
  for (const op of ranges) c("M", op, 1);
  for (const op of ops) for (const v of [PD("2024-01-02"), null, "2024-01-02", 1]) c("D", op, v);
  for (const op of ranges) for (const v of [PD("2024-01-02"), "2024-01-02"]) c("D", op, v);
  c("D", "in", [PD("2024-01-01"), null]);
  c("D", "nin", [PD("2024-01-01"), PD("2024-01-03")]);
  for (const p of ["CT", "LT"]) {
    for (const op of ops) for (const v of [T2, null, "2024-01-02T00:00:00.000Z"]) c(p, op, v);
    for (const op of ranges) for (const v of [T2, 1]) c(p, op, v);
    c(p, "in", [T1, T3]);
    c(p, "nin", [T1, null]);
  }
  for (const p of Object.keys(MODEL_MAP)) for (const v of [true, false]) c(p, "exists", v);
  return out;
}

function agrees(filter: Filter, docs: readonly Record<string, unknown>[]): void {
  let notion: NotionFilter | undefined;
  try {
    notion = toNotionFilter(filter, { properties: MODEL_MAP });
  } catch (error) {
    // Only the depth limit may refuse a filter built from translatable leaves.
    assert.ok(error instanceof UnQueryError && error.code === "SEC_LIMITS_FAIL", `unexpected ${String(error)}`);
    return;
  }
  for (const emptyNegatives of [true, false]) {
    for (const doc of docs) {
      const expected = evaluate(filter, doc);
      const actual = notion === undefined ? true : interpret(notion, doc, MODEL_MAP, emptyNegatives);
      if (actual !== expected) {
        assert.fail(`mismatch (emptyNegatives=${emptyNegatives}) for ${JSON.stringify(notion)} on ${JSON.stringify(doc)}: expected ${expected}`);
      }
    }
  }
}

test("model: every leaf and its complement agree with the evaluator under both S16 readings", () => {
  const docs = sampleDocs(150);
  const list = leaves();
  assert.ok(list.length > 150);
  for (const leaf of list) {
    agrees(leaf, docs);
    agrees(not(leaf), docs);
  }
});

test("model: random compounds agree with the evaluator", () => {
  const docs = sampleDocs(60);
  const list = leaves();
  const random = prng(7);
  const pick = (): Filter => list[Math.floor(random() * list.length)] as Filter;
  for (let i = 0; i < 400; i++) {
    const a = pick();
    const b = pick();
    const c = pick();
    agrees(not(and([a, b])), docs);
    agrees(nor([a, or([b, c])]), docs);
    agrees(and([or([a, not(b)]), c]), docs);
    agrees(not(or([and([a, b]), not(c)])), docs);
  }
});

test("hand-built invalid conditions are rejected (checkCondition)", () => {
  const opts = { properties: { a: "number" } as const };
  assertCode(() => toNotionFilter({ type: "condition", path: ["a"], op: "gte", operand: null } as never, opts), "ORDER_TYPES");
  assertCode(() => toNotionFilter({ type: "condition", path: ["a"], op: "exists", operand: "no" } as never, opts), "OPS_CORE");
});

test("an operand outside the ECSON model fails with JSON_OPERANDS_IN_MODEL, not NO_COERCION (D35)", () => {
  const fn = (): number => 1;
  const opts = { properties: { Name: "title", Tags: "multi_select" } as const };
  for (const operand of [fn, { k: fn }, [1, fn], new (class Point { x = 1; })(), new String("x"), { [Symbol("k")]: 1 }]) {
    const error = assertCode(() => toNotionFilter(condition(["Name"], "eq", operand), opts), "JSON_OPERANDS_IN_MODEL", "operand");
    assert.deepEqual(error.path, ["Name"]);
  }
  assertCode(() => toNotionFilter(condition(["Tags"], "all", ["x", fn]), opts), "JSON_OPERANDS_IN_MODEL");
});

test("a 200000-deep hand-built filter fails with SEC_LIMITS_FAIL, not RangeError (M2)", () => {
  let f: Filter = condition(["Name"], "eq", "a");
  for (let i = 0; i < 200_000; i++) f = not(f);
  assertCode(() => toNotionFilter(f, { properties: props }), "SEC_LIMITS_FAIL", "limit");
});
