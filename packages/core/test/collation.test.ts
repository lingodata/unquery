import assert from "node:assert/strict";
import { test } from "node:test";
import {
  collationKey,
  condition,
  createMatcher,
  evaluate,
  foldCase,
  fromModelJson,
  isNamedCollation,
  parseJsonFilter,
  parsePath,
  parseQueryString,
  parseSqlFilter,
  stripMarks,
  toModelJson,
  withCollation,
  type Filter,
} from "@unquery/core";
import { assertCode } from "./helpers.ts";

// Unicode full case folding (CaseFolding.txt, C and F), checked by hand against the file of Unicode 17.
const FOLDS: [string, string][] = [
  ["Straße", "strasse"], // ß folds to ss (F)
  ["ẞ", "ss"], // capital sharp s
  ["ſ", "s"], // long s
  ["K", "k"], // Kelvin sign
  ["Å", "å"], // Angstrom sign
  ["ΩΩ", "ωω"], // Ohm sign folds to omega
  ["ς", "σ"], // final sigma
  ["ϐϑϕ", "βθφ"], // Greek symbol letters
  ["İ", "i̇"], // capital I with dot: i plus combining dot (F)
  ["ı", "ı"], // dotless i folds to itself (only a T mapping exists)
  ["ﬁ", "fi"], // fi ligature
  ["ᾈ", "ἀι"], // Greek capital alpha with psili and prosgegrammeni (F)
  ["ǅ", "ǆ"], // Dž title case
  ["Ა", "ა"], // Georgian Mtavruli
  ["Ꭰ", "Ꭰ"], // Cherokee capital stays
  ["ꭰ", "Ꭰ"], // Cherokee small folds to the capital
  ["ᏸ", "Ᏸ"], // Cherokee small letters of the second block
  ["ÀÉÎÕÜ", "àéîõü"],
  ["ABC xyz 123", "abc xyz 123"],
  [" Ana ", " ana "], // no trimming
];

test("foldCase: NFC then full case folding", () => {
  for (const [input, expected] of FOLDS) assert.equal(foldCase(input), expected, JSON.stringify(input));
  assert.equal(foldCase("é"), "é"); // NFC first: decomposed and composed fold to the same string
  assert.equal(foldCase("É"), "é");
});

test("stripMarks removes nonspacing marks only", () => {
  assert.equal(stripMarks("café"), "cafe");
  assert.equal(stripMarks("Ängström"), "Angstrom");
  assert.equal(stripMarks("ắ"), "a"); // two marks
  assert.equal(stripMarks("øł"), "øł"); // letters with strokes decompose to nothing
  assert.equal(stripMarks("한"), "한"); // Hangul recomposes
  assert.equal(stripMarks("नि"), "नि"); // vowel sign i is Mc (spacing), kept
});

test("collationKey: the three named collations, no other", () => {
  assert.equal(collationKey("exact")?.("Ä"), "Ä");
  assert.equal(collationKey("case-insensitive")?.("Ä"), "ä");
  assert.equal(collationKey("case-accent-insensitive")?.("Ä"), "a");
  assert.equal(collationKey("notion"), undefined);
  assert.equal(collationKey(""), undefined);
  assert.ok(isNamedCollation("exact") && !isNamedCollation("CASE-INSENSITIVE"));
});

const P = (s: string) => parsePath(s);

test("condition keeps a collation; it needs a string-comparing operator", () => {
  const c = condition(P("name"), "eq", "Ana", undefined, "case-insensitive");
  assert.equal(c.collation, "case-insensitive");
  assert.ok(!Object.hasOwn(condition(P("name"), "eq", "Ana"), "collation"));
  assertCode(() => condition(P("tags"), "all", ["a"], undefined, "case-insensitive"), "COLLATION_OPERATORS");
  assertCode(() => condition(P("name"), "exists", true, undefined, "case-insensitive"), "COLLATION_OPERATORS");
  assertCode(() => condition(P("name"), "regex", "a", undefined, "case-insensitive"), "COLLATION_OPERATORS");
  assertCode(() => condition(P("name"), "eq", "a", undefined, ""), "COLLATION_OPERATORS");
});

test("withCollation sets the collation on every condition, once", () => {
  const f = withCollation(parseSqlFilter("a = 'x' OR (b > 'y' AND NOT c LIKE 'z%')"), "case-insensitive");
  const names: (string | undefined)[] = [];
  const walk = (filter: Filter): void => {
    if (filter.type === "condition") names.push(filter.collation);
    else if (filter.type === "not") walk(filter.filter);
    else filter.filters.forEach(walk);
  };
  walk(f);
  assert.deepEqual(names, ["case-insensitive", "case-insensitive", "case-insensitive"]);
  assertCode(() => withCollation(parseSqlFilter("a COLLATE 'exact' = 'x'"), "case-insensitive"), "COLLATION_OPERATORS");
  assertCode(() => withCollation(parseJsonFilter({ a: { "@exists": true } }), "case-insensitive"), "COLLATION_OPERATORS");
});

test("JSON syntax: @collate beside the operators", () => {
  const f = parseJsonFilter({ name: { "@eq": "ana", "@collate": "case-insensitive" } });
  assert.deepEqual(toModelJson(f), { path: ["name"], op: "eq", operand: "ana", collation: "case-insensitive" });
  const two = parseJsonFilter({ name: { "@gte": "a", "@lt": "b", "@collate": "case-accent-insensitive" } });
  assert.deepEqual(toModelJson(two), {
    and: [
      { path: ["name"], op: "gte", operand: "a", collation: "case-accent-insensitive" },
      { path: ["name"], op: "lt", operand: "b", collation: "case-accent-insensitive" },
    ],
  });
  // Through @not, the inner operators inherit it; an inner @collate replaces it.
  assert.deepEqual(toModelJson(parseJsonFilter({ name: { "@not": { "@in": ["x"] }, "@collate": "notion" } })), { not: { path: ["name"], op: "in", operand: ["x"], collation: "notion" } });
  assert.deepEqual(toModelJson(parseJsonFilter({ name: { "@not": { "@eq": "x", "@collate": "exact" }, "@collate": "notion" } })), { not: { path: ["name"], op: "eq", operand: "x", collation: "exact" } });
  assertCode(() => parseJsonFilter({ name: { "@collate": "case-insensitive" } }), "JSON_COLLATE");
  assertCode(() => parseJsonFilter({ name: { "@eq": "x", "@collate": 1 } }), "JSON_COLLATE");
  assertCode(() => parseJsonFilter({ name: { "@eq": "x", "@collate": "" } }), "JSON_COLLATE");
  assertCode(() => parseJsonFilter({ tags: { "@size": 2, "@collate": "case-insensitive" } }), "COLLATION_OPERATORS");
  assertCode(() => parseJsonFilter({ items: { "@elemMatch": { "@eq": 1 }, "@collate": "case-insensitive" } }), "COLLATION_OPERATORS");
  // Inside an elemMatch operand the element conditions may name one.
  const inner = parseJsonFilter({ items: { "@elemMatch": { name: { "@eq": "a", "@collate": "case-insensitive" } } } });
  assert.deepEqual(toModelJson(inner), { path: ["items"], op: "elemMatch", operand: { path: ["name"], op: "eq", operand: "a", collation: "case-insensitive" } });
});

test("SQL syntax: COLLATE between the field and the predicate", () => {
  assert.deepEqual(toModelJson(parseSqlFilter("name COLLATE 'case-insensitive' = 'ana'")), { path: ["name"], op: "eq", operand: "ana", collation: "case-insensitive" });
  assert.deepEqual(toModelJson(parseSqlFilter("name collate 'notion' NOT IN ('a', 'b')")), { not: { path: ["name"], op: "nin", operand: ["a", "b"], collation: "notion" } }.not);
  assert.deepEqual(toModelJson(parseSqlFilter("name COLLATE 'x' BETWEEN 'a' AND 'b'")), {
    and: [
      { path: ["name"], op: "gte", operand: "a", collation: "x" },
      { path: ["name"], op: "lte", operand: "b", collation: "x" },
    ],
  });
  assert.deepEqual(toModelJson(parseSqlFilter("name COLLATE 'x' IS NULL")), { path: ["name"], op: "eq", operand: null, collation: "x" });
  assert.deepEqual(toModelJson(parseSqlFilter("a.\"b c\"[0] COLLATE 'x' LIKE 'z%'")), { path: ["a", "b c", 0], op: "like", operand: "z%", collation: "x" });
  assertCode(() => parseSqlFilter("name COLLATE case-insensitive = 'ana'"), "SQL_REJECT"); // the name is a string literal
  assertCode(() => parseSqlFilter("name COLLATE '' = 'ana'"), "SQL_REJECT");
  assertCode(() => parseSqlFilter("name COLLATE 'x'"), "SQL_REJECT");
  assertCode(() => parseSqlFilter("collate = 1"), "SQL_REJECT"); // a keyword must be quoted as a field name
  assert.deepEqual(toModelJson(parseSqlFilter('"collate" = 1')), { path: ["collate"], op: "eq", operand: 1 });
});

test("query string: the ~ shortcut and the long forms", () => {
  const one = (qs: string) => toModelJson(parseQueryString(qs).filter);
  assert.deepEqual(one("name=~ana"), { path: ["name"], op: "eq", operand: "ana", collation: "case-insensitive" });
  assert.deepEqual(one("name=~\"Ana\""), { path: ["name"], op: "eq", operand: "Ana", collation: "case-insensitive" });
  assert.deepEqual(one("name=~>'m'"), { path: ["name"], op: "gt", operand: "m", collation: "case-insensitive" });
  assert.deepEqual(one("name=~IN ('a', 'b')"), { path: ["name"], op: "in", operand: ["a", "b"], collation: "case-insensitive" });
  assert.deepEqual(one("name=~LIKE 'a%'"), { path: ["name"], op: "like", operand: "a%", collation: "case-insensitive" });
  assert.deepEqual(one("name=~{\"@ne\":\"a\"}"), { path: ["name"], op: "ne", operand: "a", collation: "case-insensitive" });
  assert.deepEqual(one("name=~"), { path: ["name"], op: "eq", operand: "", collation: "case-insensitive" });
  assert.deepEqual(one("name=\"~x\""), { path: ["name"], op: "eq", operand: "~x" }); // a literal tilde is quoted
  assert.deepEqual(one("name=~~x"), { path: ["name"], op: "eq", operand: "~x", collation: "case-insensitive" });
  assert.deepEqual(one("name={\"@eq\":\"x\",\"@collate\":\"notion\"}"), { path: ["name"], op: "eq", operand: "x", collation: "notion" });
  assert.deepEqual(one("name=COLLATE 'notion' = 'x'"), { path: ["name"], op: "eq", operand: "x", collation: "notion" });
  assert.deepEqual(one("@q=name COLLATE 'notion' = 'x'"), { path: ["name"], op: "eq", operand: "x", collation: "notion" });
  assertCode(() => parseQueryString("name=~{\"@eq\":\"x\",\"@collate\":\"notion\"}"), "QS_COLLATE_SHORTCUT");
  assertCode(() => parseQueryString("name=~COLLATE 'notion' = 'x'"), "QS_COLLATE_SHORTCUT");
  assertCode(() => parseQueryString("name=~{\"@exists\":true}"), "QS_COLLATE_SHORTCUT");
  assert.deepEqual(one("name=~>10"), { path: ["name"], op: "gt", operand: 10, collation: "case-insensitive" }); // gt takes a collation; it changes nothing for a number
});

test("model JSON round trip keeps the collation", () => {
  const json = { path: ["name"], op: "eq", operand: "x", collation: "notion" };
  assert.deepEqual(toModelJson(fromModelJson(json)), json);
  assert.throws(() => fromModelJson({ path: ["name"], op: "eq", operand: "x", collation: 1 }), TypeError);
  assertCode(() => fromModelJson({ path: ["t"], op: "size", operand: 1, collation: "exact" }), "COLLATION_OPERATORS");
});

const CI = (name: string, op: "eq" | "ne" | "in" | "nin" | "gt" | "gte" | "lt" | "lte" | "like", v: unknown, collation: string): Filter => condition(P(name), op, v, undefined, collation);

test("evaluator: case-insensitive", () => {
  const ci = "case-insensitive";
  assert.equal(evaluate(CI("n", "eq", "straße", ci), { n: "STRASSE" }), true);
  assert.equal(evaluate(CI("n", "eq", "İstanbul", ci), { n: "istanbul" }), false); // İ folds to i with a dot
  assert.equal(evaluate(CI("n", "eq", "é", ci), { n: "É" }), true); // NFC before folding
  assert.equal(evaluate(CI("n", "eq", "ana ", ci), { n: "Ana" }), false); // no trimming
  assert.equal(evaluate(CI("n", "eq", "ana", ci), { n: "aná" }), false); // accents stay
  assert.equal(evaluate(CI("n", "ne", "ANA", ci), { n: "ana" }), false);
  assert.equal(evaluate(CI("n", "in", ["x", "ANA"], ci), { n: "ana" }), true);
  assert.equal(evaluate(CI("n", "nin", ["x", "ANA"], ci), { n: "ana" }), false);
  assert.equal(evaluate(CI("n", "eq", ["A", "b"], ci), { n: ["a", "B"] }), true); // strings inside arrays
  assert.equal(evaluate(CI("n", "eq", "a", ci), { n: ["x", "A"] }), true); // an element
  assert.equal(evaluate(CI("n", "eq", 1, ci), { n: 1 }), true); // non-strings compare as always
  assert.equal(evaluate(CI("n", "eq", "1", ci), { n: 1 }), false);
  assert.equal(evaluate(CI("n", "eq", null, ci), {}), true);
});

test("evaluator: order and like under a collation", () => {
  const ci = "case-insensitive";
  // Under exact, "Zé" < "ana" (Z is U+005A, a is U+0061); folded, "zé" > "ana". Order stays by code point:
  // folded "zé" is still before "ágata" (á is U+00E1).
  assert.equal(evaluate(CI("n", "gt", "ana", "exact"), { n: "Zé" }), false);
  assert.equal(evaluate(CI("n", "gt", "ana", ci), { n: "Zé" }), true);
  assert.equal(evaluate(CI("n", "gt", "ágata", ci), { n: "Zé" }), false);
  assert.equal(evaluate(CI("n", "gte", "ANA", ci), { n: "ana" }), true);
  assert.equal(evaluate(CI("n", "lt", "b", ci), { n: "A" }), true);
  assert.equal(evaluate(CI("n", "like", "stra%", ci), { n: "STRASSE" }), true);
  assert.equal(evaluate(CI("n", "like", "stra_e", ci), { n: "Straße" }), false); // _ is one code point of the folded text ("strasse")
  assert.equal(evaluate(CI("n", "like", "stra__e", ci), { n: "Straße" }), true);
  assert.equal(evaluate(CI("n", "like", "Stra_e", "exact"), { n: "Straße" }), true);
  assert.equal(evaluate(CI("n", "like", "50\\%", ci), { n: "50%" }), true); // escapes stay literal
  assert.equal(evaluate(CI("n", "like", "a%", ci), { n: 5 }), false);
});

// The literal runs of a long `like` pattern go through the key transform without spreading them into a call
// (a spread of a few hundred thousand arguments throws RangeError, not UnQueryError); the match is unchanged.
test("evaluator: like with a literal run of hundreds of thousands of code points", () => {
  const n = 300_000;
  const ci = "case-insensitive";
  const cai = "case-accent-insensitive";
  assert.equal(evaluate(CI("n", "like", `${"a".repeat(n)}%`, "exact"), { n: `${"a".repeat(n)}b` }), true);
  assert.equal(evaluate(CI("n", "like", `${"a".repeat(n)}%`, "exact"), { n: `${"a".repeat(n - 1)}b` }), false);
  assert.equal(evaluate(CI("n", "like", `%${"a".repeat(n)}`, ci), { n: `x${"A".repeat(n)}` }), true);
  assert.equal(evaluate(CI("n", "like", `${"ß".repeat(n)}_`, ci), { n: `${"SS".repeat(n)}!` }), true); // the run doubles when folded
  assert.equal(evaluate(CI("n", "like", `${"ß".repeat(n)}_`, ci), { n: `${"SS".repeat(n)}` }), false);
  assert.equal(evaluate(CI("n", "like", `${"é".repeat(n)}%`, cai), { n: `${"E".repeat(n)}` }), true);
  assert.equal(evaluate(CI("n", "like", `${"😀".repeat(n)}_`, "exact"), { n: `${"😀".repeat(n)}x` }), true); // astral code points
});

test("evaluator: case-accent-insensitive", () => {
  const cai = "case-accent-insensitive";
  assert.equal(evaluate(CI("n", "eq", "Ângela", cai), { n: "angela" }), true);
  assert.equal(evaluate(CI("n", "eq", "cafe", cai), { n: "CAFÉ" }), true);
  assert.equal(evaluate(CI("n", "eq", "ola", cai), { n: "øla" }), false); // ø is not o plus a mark
  assert.equal(evaluate(CI("n", "like", "%cao", cai), { n: "Coração" }), true);
  assert.equal(evaluate(CI("n", "gt", "a", cai), { n: "Á" }), false); // equal after the transform
  assert.equal(evaluate(CI("n", "gte", "a", cai), { n: "Á" }), true);
});

test("evaluator: the field's declared collation applies when the condition names none", () => {
  const declared = (path: readonly (string | number)[]): string | undefined => (path.join(".") === "name" ? "case-insensitive" : undefined);
  const match = createMatcher(parseJsonFilter({ name: "ANA", other: "ANA" }), { collation: declared });
  assert.equal(match({ name: "ana", other: "ANA" }), true);
  assert.equal(match({ name: "ana", other: "ana" }), false);
  // The condition's own collation wins over the declared one.
  assert.equal(evaluate(CI("name", "eq", "ANA", "exact"), { name: "ana" }, { collation: declared }), false);
  // Inside an elemMatch operand the resolver is not asked.
  assert.equal(evaluate(parseJsonFilter({ items: { "@elemMatch": { name: "ANA" } } }), { items: [{ name: "ana" }] }, { collation: () => "case-insensitive" }), false);
});

test("evaluator: a collation it does not know fails", () => {
  assertCode(() => evaluate(CI("n", "eq", "a", "notion"), { n: "a" }), "COLLATION_UNSUPPORTED_FAIL");
  assertCode(() => evaluate(parseJsonFilter({ n: "a" }), { n: "a" }, { collation: () => "mysql:utf8mb4_0900_ai_ci" }), "COLLATION_UNSUPPORTED_FAIL");
});
